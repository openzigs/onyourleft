// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A crash in a Delivery round, DRAWN — #2454. Until it, a crash cost the round
 * a point and nothing on screen showed it (`obstacles.ts` §"A crash costs
 * points, and nothing else"). The owner, on the tablet: "when I hit an
 * obstacle nothing happens. Should be a crash animation and then respawn the
 * user on the bike."
 *
 * ## What is drawn: the rider goes down where they are, and gets back up
 *
 * For {@link CRASH_SECONDS} after a crash the rider's bicycle, and the rider
 * on it, fall over to one side, lie there, and are back upright on the bike:
 *
 * - **Down**, over {@link CRASH_FALL_SECONDS}: the lean goes from the ride's
 *   own to {@link CRASH_LEAN_RADIANS}, gathering speed as a fall does (the
 *   square of the time).
 * - **Lying**, until {@link CRASH_RISE_AT_SECONDS}: held there, the body rolled
 *   with the bicycle rather than held upright over it, and the pedal stroke's
 *   motion stopped. The bicycle lands with weight: it lifts a little way back
 *   off the road and settles ({@link crashRebound}), where it used to stop
 *   dead at the end of its fastest frame.
 * - **Back up** — the respawn — over {@link CRASH_RISE_SECONDS}: the bicycle
 *   lies on until the rider lifts it ({@link CRASH_LIFT_AT_SECONDS}), and is
 *   eased back onto its wheels by {@link CRASH_LIFTED_SECONDS}, so the rider
 *   rejoins the ride with no jump. #3022 (ADR 0094 D-10.3) made this a real
 *   get-back-on of about 3 s: it was 0.6 s, back on the bike with one foot
 *   planted.
 *
 * ## Where: held where they fell, on the round's drawn distance (ADR 0094)
 *
 * Since ADR 0094 (#3021, superseding ADR 0059 D-2.4 for Delivery rounds) the
 * rider is drawn where the ROUND has them: `ride-round.ts` holds its drawn
 * distance still for the crash's whole length, {@link CRASH_SECONDS}
 * (`ride-round.ts` §`CRASH_STOP_SECONDS` is this constant), and pays the
 * distance out after. The chase camera follows that drawn rider, so it stops
 * with them and there is no jump back: the respawn is the bicycle standing up
 * where it fell, and riding on. The simulation is never paused or moved back:
 * that would change the trainer's timing, which ADR 0059 D-2.1 still forbids.
 *
 * ## Reduced motion (§4e)
 *
 * No fall and no rise: {@link crashShare} is a still crash pose, the bicycle
 * on its side, from the crash until the rise would have begun, and then the
 * crash is over and the rider is drawn upright as the ride draws them — no
 * animation between, and the HUD's "Crashed" ends with the pose.
 *
 * ## The realistic rider's own fall and get-up — #2493
 *
 * On top of the roll, the realistic world's MakeHuman rider plays the crash
 * clip in its own file (`realistic-assets.ts` §`REALISTIC_RIDER_CRASH_CLIP`,
 * made by `tools/realistic/blender/process_rider.py` on THIS file's times):
 * the hands off the bars and the feet off the pedals, the low arm out for the
 * road, lying along the bicycle; and since #3022 getting back on: rolled and
 * sat up off the road, crouched, stooped over the bicycle with a hand on its
 * saddle and one on its stem, standing it up, a leg swung over the saddle, and
 * the feet back on the pedals. The
 * body is blended toward it by {@link crashBodyShare}, so it starts and ends
 * on the riding pose. `GameView` hands the scene how long ago the
 * crash was only when motion is not reduced; under reduced motion the marker
 * carries no crash and the still pose above is drawn unchanged. The stylised
 * world draws no MakeHuman rider and keeps the roll, with the bicycle's
 * rebound ({@link crashRebound}) in it, as every renderer's roll has.
 *
 * ⚠️ **The body's share is not the roll's**, and was until the review of the
 * pictures of 2026-11-21. Blended by the roll's share, the body was still a
 * fifth of the way back to the saddle when the fall was nine tenths over,
 * while the clip already had it out on the road beside the bicycle: half way
 * between the two is INSIDE the frame, and the rider fell through the top
 * tube. The clip's `thrown` moment ({@link CRASH_THROWN_SECONDS}) is the body
 * off the bicycle, so the body is wholly the clip's from there, and the
 * clip's own path from thrown to landed goes over the saddle, not through it.
 * Getting back on, it is wholly the clip's until the clip has the rider back
 * on the saddle ({@link CRASH_SEATED_SECONDS}), and only then eased onto the
 * ride's own pose.
 *
 * ⚠️ **The bicycle is held still under a rider getting back on**
 * ({@link crashHeldShare}): once it is on its wheels its roll is the ride's,
 * but its cranks stay parked, its stroke stopped and its bars straight until
 * the body is eased back onto the ride's, so the clip's feet find the parked
 * pedals and its hands the bars. The clip is made on THIS file's times and
 * played on them as drawn: #2993's clip, made on a 0.3 s rise and played
 * across a 0.6 s one, is gone with that rise.
 *
 * ## A drawing, never physics
 *
 * It imports nothing. Nothing here is read by `simulation.ts`, the gradient
 * session or the trainer, and `delivery-cannot-reach-trainer.test.ts` walks
 * the Delivery modules unchanged.
 */

/** How long the fall takes, in seconds: **0.45**, about a body's height falling at 1 g. */
export const CRASH_FALL_SECONDS = 0.45;

/** When the rider starts back up, in seconds after the crash: **1.2**. */
export const CRASH_RISE_AT_SECONDS = 1.2;

/**
 * When the rider, up off the road and stooped over the bicycle, starts to lift
 * it, in seconds after the crash: **1.65** — #3022. Until then the bicycle
 * lies where it fell. It was 1.9 until the review of PR #4566, which gave the
 * quarter of a second to the leg over the saddle: 0.4 s from standing to
 * seated read as a jump.
 */
export const CRASH_LIFT_AT_SECONDS = 1.65;

/**
 * How long lifting the bicycle back onto its wheels takes, in seconds: **0.5**
 * — #3022. This project's own number.
 */
export const CRASH_LIFT_SECONDS = 0.5;

/** When the bicycle is back on its wheels, in seconds after the crash: **2.15**. */
export const CRASH_LIFTED_SECONDS = CRASH_LIFT_AT_SECONDS + CRASH_LIFT_SECONDS;

/**
 * When the rider is back on the saddle, the swung leg's foot on its pedal and
 * the other still on the road, in seconds after the crash: **2.8** — #3022.
 * From here the body is eased onto the ride's own pose.
 */
export const CRASH_SEATED_SECONDS = 2.8;

/**
 * How long getting back on takes, in seconds, from lying on the road to riding:
 * **1.8** — #3022 (ADR 0094 D-10.3): up off the road, the bicycle lifted, a
 * leg swung over the saddle and the feet onto the pedals. It was 0.6 s, the
 * rider back on the bike with one foot planted, until this clip.
 */
export const CRASH_RISE_SECONDS = 1.8;

/**
 * How long a crash is drawn, start to finish: **3 s** — ADR 0094 D-10.3's
 * "about 3 s" get-back-on. `ride-round.ts` §`CRASH_STOP_SECONDS` is this, and
 * the clip `rider.glb` carries is made on it and played on it as drawn.
 */
export const CRASH_SECONDS = CRASH_RISE_AT_SECONDS + CRASH_RISE_SECONDS;

/**
 * When the clip has the body thrown clear of the bicycle, in seconds after
 * the crash: **55 %** of the fall, `tools/realistic/blender/rider_crash.py`'s
 * `thrown` moment, held to the file by `realistic-textures.test.ts`.
 */
export const CRASH_THROWN_SECONDS = 0.55 * CRASH_FALL_SECONDS;

/** The smoothstep of `t`, held to `[0, 1]`: no jump where it starts or ends. */
function eased(t: number): number {
  const held = Math.min(1, Math.max(0, t));
  return held * held * (3 - 2 * held);
}

/**
 * How far the realistic rider's BODY is blended from its riding pose toward
 * the crash clip's, `seconds` after a crash: 0 the ride's, 1 the clip's.
 * Eased up to 1 by {@link CRASH_THROWN_SECONDS}; 1 from there until the rider
 * is back on the saddle ({@link CRASH_SEATED_SECONDS}), all through getting up,
 * lifting the bicycle and swinging a leg over; and eased back to 0 from there
 * to the crash's end, onto the ride's own pose at the ride's own crank.
 * `undefined` when no crash is drawn, as {@link crashShare}. @see the header
 * for why it is not the roll's
 */
export function crashBodyShare(seconds: number): number | undefined {
  if (crashShare(seconds, false) === undefined) return undefined;
  if (seconds < CRASH_THROWN_SECONDS) return eased(seconds / CRASH_THROWN_SECONDS);
  return 1 - eased((seconds - CRASH_SEATED_SECONDS) / (CRASH_SECONDS - CRASH_SEATED_SECONDS));
}

/**
 * How far the drawn BICYCLE is held out of the ride, `seconds` after a crash
 * whose roll is at `share` ({@link crashShare}): its cranks parked, its stroke
 * stopped and its bars straight. Through the fall and while it lies, the roll's
 * share, as #2475 drew it; from the rise, the larger of that and the body's
 * ({@link crashBodyShare}), so the bicycle stands still, its cranks where the
 * clip's feet find them, under a rider getting back on — #3022. Under reduced
 * motion (`seconds` undefined), the roll's share alone.
 */
export function crashHeldShare(seconds: number | undefined, share: number): number {
  if (seconds === undefined || !(seconds >= CRASH_RISE_AT_SECONDS)) return share;
  return Math.max(share, crashBodyShare(seconds) ?? 0);
}

/**
 * How far a fallen bicycle first lifts back off the road, in radians: **5°**
 * at the envelope, 2.38° at the top of its one visible bounce (0.06 s after
 * it lands). It lands at
 * about 330° a second and leaves at about 87: a quarter of it back, a bicycle
 * on tarmac and not a ball. This project's own number.
 */
export const CRASH_REBOUND_RADIANS = (5 * Math.PI) / 180;

/** How long each of the fallen bicycle's bounces takes, in seconds: **0.18**. */
export const CRASH_REBOUND_BOUNCE_SECONDS = 0.18;

/** How many times it bounces before it lies still: **3**, the last under a tenth of a degree. */
export const CRASH_REBOUND_BOUNCES = 3;

/** The time over which each bounce is 1/e of the last, in seconds: **0.1**. */
export const CRASH_REBOUND_DECAY_SECONDS = 0.1;

/**
 * How far the fallen bicycle is lifted back off the road, `seconds` after a
 * crash, in radians toward upright: nought until it lands, then
 * {@link CRASH_REBOUND_BOUNCES} bounces that die away
 * ({@link CRASH_REBOUND_RADIANS}), and nought from there, so it lies still
 * well before the rider starts back up. Never below the road: it is taken OFF
 * the lean. Not drawn under reduced motion, whose crash is a still pose
 * (`scene.ts`).
 */
export function crashRebound(seconds: number): number {
  const since = seconds - CRASH_FALL_SECONDS;
  if (!(since > 0) || since >= CRASH_REBOUND_BOUNCES * CRASH_REBOUND_BOUNCE_SECONDS) return 0;
  return (
    CRASH_REBOUND_RADIANS *
    Math.exp(-since / CRASH_REBOUND_DECAY_SECONDS) *
    Math.abs(Math.sin((Math.PI * since) / CRASH_REBOUND_BOUNCE_SECONDS))
  );
}

/**
 * How far over a fallen bicycle lies, in radians from upright: **75°** — on
 * its side, short of flat so the rider stays in sight from the chase camera.
 */
export const CRASH_LEAN_RADIANS = (75 * Math.PI) / 180;

/**
 * How far into the crash pose the rider's bicycle is drawn, `seconds` after a
 * crash: 0 on its wheels as the ride draws it, 1 on its side. `undefined`
 * before the crash (a negative or non-finite time) and once
 * {@link CRASH_SECONDS} have passed — under reduced motion once
 * {@link CRASH_RISE_AT_SECONDS} have: the crash is over and the ride is drawn
 * as it is. #3022: the bicycle lies until the rider lifts it
 * ({@link CRASH_LIFT_AT_SECONDS}), is back on its wheels by
 * {@link CRASH_LIFTED_SECONDS}, and is 0 from there to the end while the
 * rider gets back on.
 */
export function crashShare(seconds: number, reducedMotion: boolean): number | undefined {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= CRASH_SECONDS) return undefined;
  // #2454's review: over at the rise under reduced motion, not a still upright
  // pose until CRASH_SECONDS, so the HUD's "Crashed" ends as the rider is up.
  if (reducedMotion) return seconds < CRASH_RISE_AT_SECONDS ? 1 : undefined;
  if (seconds < CRASH_FALL_SECONDS) return (seconds / CRASH_FALL_SECONDS) ** 2;
  // Back on its wheels from the lifted moment to the end.
  if (seconds >= CRASH_LIFTED_SECONDS) return 0;
  // Smoothstep down to nought: no jump as the lift starts or as it ends.
  return 1 - eased((seconds - CRASH_LIFT_AT_SECONDS) / CRASH_LIFT_SECONDS);
}

/** Which way a crashed rider falls: to the rider's right (`1`) or left (`-1`). */
export type CrashSide = 1 | -1;

/**
 * A crash being drawn: when it happened, by `GameView`'s crash clock — the
 * frames the loop ran, so a pause does not use it up — and which way the rider
 * falls.
 */
export interface DrawnCrash {
  readonly atMs: number;
  readonly side: CrashSide;
}

/**
 * The crash to draw once another happens at `atMs`, falling to `side`: that
 * one, unless `drawing` is still being drawn under `reducedMotion` — a rider already down does not
 * jump back up to fall again, so a second obstacle hit while down is drawn as
 * the first. Its point and its sentence are the round's, as before.
 */
export function crashFrom(
  drawing: DrawnCrash | undefined,
  atMs: number,
  side: CrashSide,
  reducedMotion: boolean,
): DrawnCrash {
  // #2454's review: over when {@link crashShare} says it is, reduced motion's
  // shorter crash included, so a crash after the pose has ended is drawn.
  if (
    drawing !== undefined &&
    crashShare((atMs - drawing.atMs) / 1000, reducedMotion) !== undefined
  ) {
    return drawing;
  }
  return { atMs, side };
}

/**
 * Which way a rider steered to `offset` metres right of the centre line falls:
 * toward the edge of the road their lane is on, the right from the middle.
 */
export function crashSideFor(offset: number): CrashSide {
  return offset < 0 ? -1 : 1;
}

/**
 * The rider's drawn roll a share `share` of the way into a crash to `side`,
 * from the ride's own `bicycle` and `body` (`bicycle.ts` §`RiderRoll`): the
 * bicycle toward {@link CRASH_LEAN_RADIANS} on that side, and the body's roll
 * relative to it toward nought, so a fallen rider lies with the bicycle.
 * `rebound` ({@link crashRebound}) is how far the bicycle is lifted back off
 * the road as it lands, radians toward upright; none unless given.
 */
export function crashedRoll(
  roll: { readonly bicycle: number; readonly body: number },
  share: number,
  side: CrashSide,
  rebound = 0,
): { readonly bicycle: number; readonly body: number } {
  return {
    bicycle: roll.bicycle + (side * (CRASH_LEAN_RADIANS - rebound) - roll.bicycle) * share,
    // `+ 0` so that a fallen rider's body is `0` and never `-0`, as `bicycleRoll`'s.
    body: roll.body * (1 - share) + 0,
  };
}
