// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the people who stand and sit beside the road do as the rider comes by —
 * #5035: they look about, they watch the rider, and some of them wave, clap or
 * cheer. Under it all the library's own idle goes on (`people-rig.ts`), so
 * nobody ever stands still.
 *
 * Who greets, and how, is seeded where they stand (`still-people.ts`
 * §`greetingOf`); this file says how far into it they are this frame. That is
 * the one thing here with a memory: an arm goes up over
 * {@link GREET_SECONDS} of the RIDE's clock and a head turns no faster than a
 * neck does, whatever the rider's speed and wherever they stop, so nobody
 * snaps — and a ride that is held holds them.
 *
 * Reduced motion: nobody greets, and nobody turns their head. They stand and
 * breathe.
 *
 * Pure, and names no rendering library.
 */

import { GREETINGS, isGait, isGreeting, wrappedPhase, type Greeting, type Motion } from './gait';
import type { Person } from './people';
import { uniformFrom } from './seeded';

/** How long an arm takes to go up, or down again, in seconds: **0.9**. */
export const GREET_SECONDS = 0.9;

/** How often each greeting goes through its cycle, a second: a clap, a wave there and back, a cheer's pump. */
export const GREETINGS_PER_SECOND: Readonly<Record<Greeting, number>> = {
  clap: 2,
  wave: 1.25,
  cheer: 1.5,
};

/** How much faster or slower than {@link GREETINGS_PER_SECOND} somebody's own is: **15 %** either way. */
const OWN_PACE = 0.15;

/** How near the rider those who watch turn to look, in metres: **35**. */
export const WATCH_METRES = 35;

/** The share of those who only stand or sit who watch the rider by: **0.7**. A greeter always does. */
export const WATCH_SHARE = 0.7;

/** How far round a head goes to look, radians: **65°**, neck and shoulders together. */
export const LOOK_MOST = (65 * Math.PI) / 180;

/** How far to the side something may be and still be looked at: **115°**. Past it they look away. */
const LOOK_BEHIND = (115 * Math.PI) / 180;

/** How long between two looks about, seconds: **4** and up to **5** more, each person's own. */
const LOOK_SECONDS = [4, 9] as const;

/** How far round a look about goes, radians: up to **32°** either way. */
const LOOK_ABOUT = (32 * Math.PI) / 180;

/** The share of looks about that are back ahead. */
const AHEAD_SHARE = 0.4;

/** How quickly a head nears where it is to look, seconds, and the fastest it turns, radians a second. */
const TURN_SECONDS = 0.28;
const TURN_MOST = 2.2;

/** A gap in the ride's clock this long is a cut to another time: they are simply as they would be. */
const CUT_SECONDS = 2;

/**
 * Where somebody is looking of their own accord, radians to their left, at
 * `seconds` of the ride: at one thing for some seconds, and then another.
 */
export function lookAbout(id: number, seconds: number): number {
  const each = LOOK_SECONDS[0] + (LOOK_SECONDS[1] - LOOK_SECONDS[0]) * uniformFrom(id, 50);
  const look = Math.floor(seconds / each + uniformFrom(id, 51));
  const share = uniformFrom(id ^ Math.imul(look + 1, 0x9e3779b1), 52);
  if (share < AHEAD_SHARE) return 0;
  return LOOK_ABOUT * (((share - AHEAD_SHARE) / (1 - AHEAD_SHARE)) * 2 - 1);
}

/** An angle brought into `(-π, π]`. */
function turned(angle: number): number {
  return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
}

/** Where `person` would look this frame, radians to their left: at the rider, if they watch, or about. */
function lookOf(person: Person, rider: { readonly x: number; readonly z: number }): number {
  const watches = isGreeting(person.gait) || uniformFrom(person.id, 53) < WATCH_SHARE;
  if (watches && person.distance < WATCH_METRES) {
    const to = turned(Math.atan2(rider.x - person.x, rider.z - person.z) - person.yaw);
    if (Math.abs(to) < LOOK_BEHIND) return Math.min(LOOK_MOST, Math.max(-LOOK_MOST, to));
  }
  return lookAbout(person.id, person.clock);
}

/** What somebody is doing this frame, over their idle. */
export interface Act {
  readonly gait: Motion;
  /** A greeting's own place in its cycle, or the person's phase as it was. */
  readonly phase: number;
  /** How far into the greeting they are: 0 not at all, 1 wholly. */
  readonly greet: number;
  /** How far round their head is, radians to their left. */
  readonly gaze: number;
}

interface Doing {
  readonly clock: number;
  readonly greeting: Greeting | undefined;
  readonly greet: number;
  readonly gaze: number;
}

/** What a view's people do, from one frame to the next. */
export class PeopleActs {
  #held = new Map<number, Doing>();

  /**
   * This frame's {@link Act} of everybody in `people`, in their order, as the
   * rider at `rider` goes by; `steady` for a rider who asked for reduced motion.
   */
  give(
    people: readonly Person[],
    rider: { readonly x: number; readonly z: number },
    steady: boolean,
  ): readonly Act[] {
    const last = this.#held;
    this.#held = new Map();
    return people.map((person) => {
      const { id, gait, phase, clock } = person;
      if (isGait(gait)) return { gait, phase, greet: 0, gaze: 0 };
      const wanted = isGreeting(gait) && !steady ? gait : undefined;
      const looked = steady ? 0 : lookOf(person, rider);
      const was = last.get(id);
      const gone = was === undefined ? Number.NaN : clock - was.clock;
      let greeting = wanted;
      let greet = wanted === undefined ? 0 : 1;
      let gaze = looked;
      if (was !== undefined && !steady && gone >= 0 && gone < CUT_SECONDS) {
        // One greeting is let down before another is begun.
        if (was.greet > 0 && was.greeting !== wanted) greeting = was.greeting;
        const to = greeting !== undefined && greeting === wanted ? 1 : 0;
        const step = gone / GREET_SECONDS;
        greet = to > was.greet ? Math.min(to, was.greet + step) : Math.max(to, was.greet - step);
        const nearer = (looked - was.gaze) * (1 - Math.exp(-gone / TURN_SECONDS));
        const most = TURN_MOST * gone;
        gaze = was.gaze + Math.min(most, Math.max(-most, nearer));
      }
      this.#held.set(id, { clock, greeting, greet, gaze });
      if (greeting === undefined || greet === 0) {
        return { gait: isGreeting(gait) ? 'stand' : gait, phase, greet: 0, gaze };
      }
      const own = 1 + OWN_PACE * (2 * uniformFrom(id, 54 + GREETINGS.indexOf(greeting)) - 1);
      const cycle = clock * GREETINGS_PER_SECOND[greeting] * own + uniformFrom(id, 58);
      return { gait: greeting, phase: wrappedPhase(cycle), greet, gaze };
    });
  }
}
