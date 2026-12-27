// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of the other riders wears the realistic body, held from frame to
 * frame — #783's rule, and since #5003 one that does not flick.
 *
 * ## Why
 *
 * A realistic frame draws two other riders in the realistic body
 * (`realistic-budget.ts` §`REALISTIC_REMOTE_RIDERS`) and the next ones as
 * stand-ins. Until #5003 the two were the nearest two, sorted afresh on every
 * frame: in a group the second and the third are about as far away as each
 * other, so they changed bodies in one frame, and back again.
 *
 * ## The rule
 *
 * There are two **places** for a detailed body, and a rider who has one keeps
 * it. A place changes hands only when
 *
 * 1. somebody without one has been **better placed** than its rider for
 *    {@link KEPT_FOR_SECONDS} without a break: wholly in the camera's view,
 *    and either its rider is out of it or they are nearer by
 *    {@link CLEARLY_NEARER}; and
 * 2. no other place is changing hands.
 *
 * *Wholly in view* is a metre inside the frame's side and not faded at all
 * between the camera and the rider (`rider-fade.ts`); *out of it* is a metre
 * outside, or faded out entirely. So a rider on the wheel behind, who is not
 * drawn at all, gives a place up to one ahead, and one who comes and goes at
 * the frame's edge or at the fade's, as that wheel does through a bend, does
 * neither: they keep a place and are not given one.
 *
 * Nearer is by straight-line distance from the rider's own marker, #783's
 * measure and the one `name-tags.ts` names by; it is internal to the
 * renderer, and never shown as an order.
 *
 * ## The change itself
 *
 * A rider in view is **dissolved** from one body to the other over
 * {@link DISSOLVE_SECONDS}: for each pixel the same dither says which of the
 * two is drawn there ({@link realisticFade}, {@link standInFade}), so the
 * rider is never seen through and never drawn twice. The one giving a place up
 * goes first and the one taking it after, so there are never more than two
 * realistic bodies in a frame. A rider out of view changes at once, and so
 * does one who was not drawn on the frame before: there is nothing to pop.
 *
 * Both bodies are placed from the one {@link RiderMarker}, so where the rider
 * is, their kit, their lean and their cranks are the same in both.
 *
 * ⚠️ **By {@link RiderMarker.who}, and a marker without one is nobody
 * twice.** A frame built by hand names nobody, so each of its frames is
 * dressed as the first is: the nearest two in view, at once. That is the
 * UNSAFE way round for a ride that forgot to say who is who, so
 * `scene.test.ts` and `rider-detail-rides.test.ts` read it back.
 *
 * On the ride's own clock ({@link RiderMarker.rideSeconds}), so a frame drawn
 * twice is the same twice and a held ride holds a dissolve.
 *
 * ⚠️ **Only the drawn picture.** Nothing here is read by the simulation, the
 * race, a draft or a trainer.
 *
 * Allocates nothing on a frame once it has seen as many riders as the frame
 * carries. Pure, and naming no rendering library — `three-seam.test.ts`.
 */

import type { CameraRig } from './camera';
import type { RiderMarker } from './port';
import { REALISTIC_REMOTE_RIDERS, REALISTIC_REMOTE_STYLISED_RIDERS } from './realistic-budget';
import { riderFaded, type RiderFadeLine } from './rider-fade';

/**
 * How much nearer than the rider holding a place another must be to be better
 * placed: at least this many **metres**, and at most this **share** of the
 * holder's distance. The metres are for riders close by: a line's wheels are
 * 2.4 m apart, so the next in it is never clearly nearer and the next but one
 * is. The share is for riders up the road, where a few metres change nothing
 * that can be seen.
 */
export const CLEARLY_NEARER = { metres: 3, share: 0.6 } as const;

/**
 * For how long, without a break, somebody must be better placed to take a
 * place: **4 s** of the ride. Measured over ten minutes each of five group
 * rides and four races (#5003's pull request): a second or two less changes no
 * more in a group and up to a fifth more in a race, and each second longer
 * leaves the nearest rider in view a stand-in for longer.
 */
export const KEPT_FOR_SECONDS = 4;

/** How long a rider in view takes to change from one body to the other, seconds of the ride. */
export const DISSOLVE_SECONDS = 0.6;

/** How far from the middle of a rider any of them or their bicycle is, metres: half a bicycle and a little. */
const RIDER_REACH_METRES = 1;

type Who = NonNullable<RiderMarker['who']>;

/** Outside the frame, or faded out entirely. */
const UNSEEN = 0;
/** Across the frame's edge, or part faded: enough to keep a body by, and not to be given one. */
const PARTLY = 1;
/** All of them in the frame, and none of them faded. */
const WHOLE = 2;

/** One of the other riders, as this frame has them. */
interface Other {
  marker: RiderMarker;
  who: Who;
  metres: number;
  sight: typeof UNSEEN | typeof PARTLY | typeof WHOLE;
}

/** One of the places for a detailed body. */
interface Place {
  who: Who | undefined;
  /** How much of its rider is drawn as the stand-in: 0 realistic, 1 not. */
  standIn: number;
  /** Which way {@link standIn} is going: 1 giving the place up, −1 taking it, 0 held. */
  going: 1 | -1 | 0;
  /** Since when somebody has been better placed than its rider, seconds of the ride. */
  beatenSince: number | undefined;
}

/** A rider part-way between the two bodies on this frame. */
export interface Dissolving {
  /** Who, as the frame's own marker; `undefined` when nobody is. */
  marker: RiderMarker | undefined;
  /** How much of them is drawn as the stand-in, 0 to 1. */
  standIn: number;
}

/** A realistic frame's riders: what each belt draws. */
export interface DetailSplit {
  /** The rider, the pacer and the ghost, then whoever holds a place. */
  readonly realistic: readonly RiderMarker[];
  /** The stand-ins, nearest first; whoever is dissolving is in both lists. */
  readonly stylised: readonly RiderMarker[];
  readonly dissolving: Readonly<Dissolving>;
}

const nearestFirst = (a: Other, b: Other): number => a.metres - b.metres;

/** Whether this marker is one the places are for: a room's rider, or a race's or a group's bot. */
function isOther(marker: RiderMarker): boolean {
  // #1971: a race runs in no room (ADR 0060 D-7.3, D-8), so the two never share the split.
  return marker.kind === 'remote' || marker.racer === true;
}

/** Which other riders are drawn in detail, over one view's frames. See the file comment. */
export class RiderDetail {
  readonly #places: readonly Place[] = Array.from({ length: REALISTIC_REMOTE_RIDERS }, () => ({
    who: undefined,
    standIn: 0,
    going: 0,
    beatenSince: undefined,
  }));
  /** Every rider record ever needed at once, reused; {@link #others} is this frame's. */
  readonly #pool: Other[] = [];
  readonly #others: Other[] = [];
  readonly #realistic: RiderMarker[] = [];
  readonly #stylised: RiderMarker[] = [];
  readonly #dissolving: Dissolving = { marker: undefined, standIn: 0 };
  readonly #split: DetailSplit = {
    realistic: this.#realistic,
    stylised: this.#stylised,
    dissolving: this.#dissolving,
  };
  /** Who was drawn on the last frame, and on this one. */
  #before = new Set<Who>();
  #now = new Set<Who>();
  #seconds = Number.NEGATIVE_INFINITY;
  /** Names a marker that says nobody: a number no other frame's has, below every room's. */
  #nobody = 0;

  /**
   * This frame's riders, split. What it returns is lent: the next call writes
   * over it.
   *
   * @param rig the frame's camera; with none, every rider is in view.
   * @param spread metres to each side of its axis the frame shows, a metre of
   *   depth (`camera.ts` §`horizontalSpread`).
   * @param fade the frame's fade line, if it has one (`rider-fade.ts`).
   */
  split(
    markers: readonly RiderMarker[],
    rig?: CameraRig,
    spread = 0,
    fade?: RiderFadeLine,
  ): DetailSplit {
    const seconds = this.#read(markers, rig, spread, fade);
    // The clock going back is another ride: nobody was drawn before it.
    if (seconds < this.#seconds) this.#before.clear();
    const passed = Math.max(0, seconds - this.#seconds);
    this.#seconds = seconds;
    this.#letGo();
    this.#dissolve(passed);
    this.#fill();
    this.#handOver(seconds);
    this.#fill();
    this.#lay();
    const last = this.#before;
    this.#before = this.#now;
    this.#now = last;
    return this.#split;
  }

  /** Reads the frame's riders into {@link #others}, nearest first and no more than are drawn. Answers with the ride's clock. */
  #read(
    markers: readonly RiderMarker[],
    rig: CameraRig | undefined,
    spread: number,
    fade: RiderFadeLine | undefined,
  ): number {
    let own: RiderMarker | undefined;
    this.#realistic.length = 0;
    this.#others.length = 0;
    for (const marker of markers) {
      if (own === undefined && marker.kind === 'rider') own = marker;
      if (!isOther(marker)) this.#realistic.push(marker);
    }
    for (const marker of markers) {
      if (!isOther(marker)) continue;
      const other = (this.#pool[this.#others.length] ??= {
        marker,
        who: 0,
        metres: 0,
        sight: WHOLE,
      });
      other.marker = marker;
      other.who = marker.who ?? (this.#nobody -= 1);
      other.metres =
        own === undefined ? 0 : Math.hypot(marker.x - own.x, marker.y - own.y, marker.z - own.z);
      const faded = riderFaded(marker, fade);
      const inside = rig === undefined ? RIDER_REACH_METRES : insideFrame(marker, rig, spread);
      other.sight =
        faded === 0 && inside >= RIDER_REACH_METRES
          ? WHOLE
          : faded < 1 && inside > -RIDER_REACH_METRES
            ? PARTLY
            : UNSEEN;
      this.#others.push(other);
    }
    this.#others.sort(nearestFirst);
    this.#others.length = Math.min(
      this.#others.length,
      REALISTIC_REMOTE_RIDERS + REALISTIC_REMOTE_STYLISED_RIDERS,
    );
    this.#now.clear();
    for (const other of this.#others) this.#now.add(other.who);
    return own?.rideSeconds ?? 0;
  }

  /** Empties the place of a rider the frame no longer draws, or did not draw before. */
  #letGo(): void {
    for (const place of this.#places) {
      if (place.who === undefined) continue;
      if (this.#now.has(place.who) && this.#before.has(place.who)) continue;
      empty(place);
    }
  }

  /** Moves whoever is changing bodies on by `passed` seconds; at once where they are out of view. */
  #dissolve(passed: number): void {
    for (const place of this.#places) {
      if (place.going === 0) continue;
      const step =
        (this.#of(place.who)?.sight ?? UNSEEN) === UNSEEN ? 1 : passed / DISSOLVE_SECONDS;
      place.standIn = Math.min(1, Math.max(0, place.standIn + place.going * step));
      if (place.going === 1 && place.standIn === 1) empty(place);
      else if (place.going === -1 && place.standIn === 0) place.going = 0;
    }
  }

  /** Has the place whose rider has been worst placed for long enough begin to be given up. */
  #handOver(seconds: number): void {
    const best = this.#bestWithout();
    let given: Place | undefined;
    let least: Other | undefined;
    for (const place of this.#places) {
      const holder = this.#of(place.who);
      if (holder === undefined || best === undefined || !betterPlaced(best, holder)) {
        place.beatenSince = undefined;
        continue;
      }
      place.beatenSince ??= seconds;
      if (seconds - place.beatenSince < KEPT_FOR_SECONDS) continue;
      if (least !== undefined && !worsePlaced(holder, least)) continue;
      given = place;
      least = holder;
    }
    if (given === undefined || this.#places.some(changing)) return;
    given.beatenSince = undefined;
    if (least === undefined || least.sight === UNSEEN) empty(given);
    else given.going = 1;
  }

  /** Gives each empty place to the best placed rider without one, and waits while another dissolves. */
  #fill(): void {
    for (const place of this.#places) {
      if (place.who !== undefined) continue;
      const best = this.#bestWithout();
      if (best === undefined) return;
      const pops = best.sight !== UNSEEN && this.#before.has(best.who);
      if (pops && this.#places.some(changing)) return;
      place.who = best.who;
      place.standIn = pops ? 1 : 0;
      place.going = pops ? -1 : 0;
    }
  }

  /** Lays the two lists out: a place's rider always after the same ones, the stand-ins nearest first. */
  #lay(): void {
    this.#dissolving.marker = undefined;
    this.#dissolving.standIn = 0;
    this.#stylised.length = 0;
    for (const place of this.#places) {
      const holder = this.#of(place.who);
      if (holder === undefined) continue;
      this.#realistic.push(holder.marker);
      if (place.going === 0) continue;
      this.#dissolving.marker = holder.marker;
      this.#dissolving.standIn = place.standIn;
    }
    for (const other of this.#others) {
      if (!this.#holds(other.who) || other.marker === this.#dissolving.marker) {
        this.#stylised.push(other.marker);
      }
    }
  }

  #of(who: Who | undefined): Other | undefined {
    if (who === undefined) return undefined;
    for (const other of this.#others) if (other.who === who) return other;
    return undefined;
  }

  #holds(who: Who): boolean {
    for (const place of this.#places) if (place.who === who) return true;
    return false;
  }

  /** The best placed rider with no place. */
  #bestWithout(): Other | undefined {
    let best: Other | undefined;
    for (const other of this.#others) {
      if (this.#holds(other.who)) continue;
      if (best === undefined || worsePlaced(best, other)) best = other;
    }
    return best;
  }
}

const changing = (place: Place): boolean => place.going !== 0;

function empty(place: Place): void {
  place.who = undefined;
  place.standIn = 0;
  place.going = 0;
  place.beatenSince = undefined;
}

/** Whether `one` is worse placed than `other`: less of them seen, or as much and farther. */
function worsePlaced(one: Other, other: Other): boolean {
  return one.sight === other.sight ? one.metres > other.metres : one.sight < other.sight;
}

/** Whether `other` is better placed than a place's `holder` by enough to take it. */
function betterPlaced(other: Other, holder: Other): boolean {
  if (other.sight !== WHOLE) return false;
  return (
    holder.sight === UNSEEN ||
    (holder.metres - other.metres >= CLEARLY_NEARER.metres &&
      other.metres <= holder.metres * CLEARLY_NEARER.share)
  );
}

/** How far inside the frame's nearer side the middle of a rider is, in plan, metres; under nought outside it. */
function insideFrame(marker: RiderMarker, rig: CameraRig, spread: number): number {
  const alongX = rig.target.x - rig.eye.x;
  const alongZ = rig.target.z - rig.eye.z;
  const length = Math.hypot(alongX, alongZ);
  if (!(length > 0)) return RIDER_REACH_METRES;
  const x = marker.x - rig.eye.x;
  const z = marker.z - rig.eye.z;
  const depth = (x * alongX + z * alongZ) / length;
  if (!(depth > 0)) return Number.NEGATIVE_INFINITY;
  return depth * spread - Math.abs(x * alongZ - z * alongX) / length;
}

/**
 * How much of a rider the realistic belt leaves out, 0 to 1: the fade beside
 * the camera (`rider-fade.ts` §`riderFaded`), and while they dissolve, the
 * share the stand-in is drawn in.
 */
export function realisticFade(
  faded: number,
  marker: RiderMarker,
  dissolving: Readonly<Dissolving> | undefined,
): number {
  return dissolving?.marker === marker ? Math.max(faded, dissolving.standIn) : faded;
}

/**
 * How much of a rider the stand-ins' belt leaves out, as its shader reads it
 * (`three-renderer.ts` §`riderFadeDiscard`): `faded` as it is; and while they
 * dissolve, **the share it keeps, negative**, which keeps exactly the pixels
 * {@link realisticFade} leaves out — less whatever the fade beside the camera
 * takes, so that the two together are drawn as much as one rider would be.
 */
export function standInFade(
  faded: number,
  marker: RiderMarker,
  dissolving: Readonly<Dissolving> | undefined,
): number {
  if (dissolving?.marker !== marker) return faded;
  const kept = dissolving.standIn - faded;
  // Nought kept is all of it left out: `-0` would read as none.
  return kept > 0 ? -kept : 1;
}
