// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of the twelve each person beside the road is, among whoever else is in
 * view — #5034: so that nobody meets the same person twice on one street.
 *
 * ## Why their own seed is not enough
 *
 * `people.ts` §`dressedFor` says who somebody is by themselves. Six or seven of
 * the twelve are dressed for any one day, a full street has twenty people in
 * view, and they walk about: two who are the same come together sooner or
 * later, or stand opposite each other on the two pavements.
 *
 * ## What it holds to
 *
 * - **The same person is never twice within {@link TWICE_BESIDE_METRES}**
 *   on one side of the road, **nor within {@link TWICE_ACROSS_METRES}** on the
 *   two sides of it: not as somebody comes into view, nor in the
 *   {@link FORESEEN_SECONDS} after it, by where each is walking and where
 *   they turn.
 * - **Nobody becomes somebody else.** Who a person is, is settled when they
 *   come into view and kept while they are in it.
 * - **Somebody there is nobody left to be is not drawn**, until there is: then
 *   they fade in over some metres as the rider comes on, as everybody does at
 *   the edge of who is drawn ({@link CastPerson.present}), or not at all if
 *   the rider is near by then.
 *
 * Two kinds are let be. A cold day has one person dressed to run, so runners
 * are never left out. And a crowd behind a gantry's barriers is a crowd: more
 * people than there are, shoulder to shoulder. Each of them is whoever stands
 * furthest off among the others.
 *
 * Pure, and names no rendering library.
 */

import { wearOn, whoMay, type Person, type Wear } from './people';
import { SOLID_METRES } from './people-levels';
import type { Nature } from './season';

/** How near each other on one side of the road the same person never is, metres: **30**. */
export const TWICE_BESIDE_METRES = 30;

/** And on the two sides of it, where both are seen at once: **60**. */
export const TWICE_ACROSS_METRES = 60;

/** How long ahead two people's walks are looked along, seconds: a street's length at a rider's pace. */
export const FORESEEN_SECONDS = 25;

/** Somebody let in late fades in over this much of the rider's way to them, metres. */
const LATE_METRES = 12;

/** Further than this in one frame, metres, and the view has cut to somewhere else (`people-levels.ts`). */
const CUT_METRES = 5;

/** Somebody to be cast: a person, and how far from the eye they count as. */
export interface CastWanted {
  readonly person: Person;
  readonly metres: number;
}

/** Who somebody is. */
export interface CastPerson {
  /** Their place in `people.ts` §`PEOPLE_BODIES`. */
  readonly body: number;
  /** How much of them is there, `[0, 1]`. */
  readonly present: number;
}

interface Held {
  /** Nobody, while there is nobody for them to be. */
  readonly body: number | undefined;
  readonly metres: number;
  /** What day they are dressed for: on another they are somebody else. */
  readonly wear: Wear;
  /** How far off they were when they were let in, where that was late. */
  readonly late: number | undefined;
}

/** Seconds between the moments two walks are compared at. */
const STEP_SECONDS = 1;

/** Where somebody is `seconds` on, across the ground from where they are: there, and back from their line's end. */
function goneIn({ pace, turnsIn = Number.POSITIVE_INFINITY }: Person, seconds: number): number {
  const gone = pace * seconds;
  return gone <= turnsIn ? gone : 2 * turnsIn - gone;
}

/** Whether two people who are the same would be seen to be, now or as they walk on. */
function meet(a: Person, b: Person): boolean {
  const least =
    a.side !== undefined && b.side !== undefined && a.side !== b.side
      ? TWICE_ACROSS_METRES
      : TWICE_BESIDE_METRES;
  const [x, z] = [a.x - b.x, a.z - b.z];
  const apart = Math.hypot(x, z);
  if (apart < least) return true;
  if (apart > least + (a.pace + b.pace) * FORESEEN_SECONDS) return false;
  const [ax, az, bx, bz] = [Math.sin(a.yaw), Math.cos(a.yaw), Math.sin(b.yaw), Math.cos(b.yaw)];
  for (let seconds = STEP_SECONDS; seconds <= FORESEEN_SECONDS; seconds += STEP_SECONDS) {
    const [own, other] = [goneIn(a, seconds), goneIn(b, seconds)];
    if (Math.hypot(x + ax * own - bx * other, z + az * own - bz * other) < least) return true;
  }
  return false;
}

/** Which of `bodies` stands furthest off among `others`, by who they are: the first that is not there at all. */
function furthest(bodies: readonly number[], person: Person, others: readonly Seen[]): number {
  const off = (body: number): number =>
    others.reduce(
      (least, other) =>
        other.body === body
          ? Math.min(least, Math.hypot(other.person.x - person.x, other.person.z - person.z))
          : least,
      Number.POSITIVE_INFINITY,
    );
  return bodies.reduce((best, body) => (off(body) > off(best) ? body : best));
}

interface Seen {
  readonly person: Person;
  readonly body: number;
}

/** Who a view's people are, from one frame to the next. */
export class PeopleCast {
  #held = new Map<number, Held>();

  /** Who each of `people` is on a day of `nature`, in their order: nobody, where there is nobody left to be. */
  give(people: readonly CastWanted[], nature: Nature): readonly (CastPerson | undefined)[] {
    const last = this.#held;
    const now = new Map<number, Held>();
    const street: Seen[] = [];
    const crowd: Seen[] = [];
    const cast = (person: Person, held: Held): void => {
      now.set(person.id, held);
      if (held.body === undefined) return;
      (person.on === 'spectator' ? crowd : street).push({ person, body: held.body });
    };
    const waiting: { readonly person: Person; readonly held: Held; readonly before: boolean }[] =
      [];
    for (const { person, metres } of people) {
      const was = last.get(person.id);
      const wear = wearOn(person.look, nature);
      const same = was?.wear === wear && Math.abs(was.metres - metres) <= CUT_METRES;
      if (same && was.body !== undefined) cast(person, { ...was, metres });
      else {
        const held = { body: undefined, metres, wear, late: undefined };
        waiting.push({ person, held, before: same });
      }
    }
    // The nearest first: those who are seen best have the most to choose from.
    waiting.sort((a, b) => a.held.metres - b.held.metres);
    for (const { person, held, before } of waiting) {
      const { metres } = held;
      const bodies = whoMay(person.look, nature);
      const free = (body: number): boolean =>
        !street.some((other) => other.body === body && meet(person, other.person));
      const body =
        person.on === 'spectator'
          ? furthest(bodies, person, crowd)
          : (bodies.find(free) ?? (person.look.out === 'runs' ? bodies[0] : undefined));
      // Too near by now to fade in before the rider is beside them.
      const missed = before && metres < SOLID_METRES + LATE_METRES;
      cast(person, missed ? held : { ...held, body, late: before ? metres : undefined });
    }
    this.#held = now;
    return people.map(({ person, metres }) => {
      const { body, late } = now.get(person.id) as Held;
      if (body === undefined) return undefined;
      return {
        body,
        present: late === undefined ? 1 : Math.min(1, Math.max(0, (late - metres) / LATE_METRES)),
      };
    });
  }
}
