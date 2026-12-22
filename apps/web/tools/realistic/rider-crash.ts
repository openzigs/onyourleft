// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the rider's crash clip is made on — #2493.
 *
 * `blender/process_rider.py` step 10 poses the MakeHuman rider onto each
 * moment `blender/rider_crash.py` names and writes the poses into `rider.glb`
 * as the animation `realistic-assets.ts` §`REALISTIC_RIDER_CRASH_CLIP`. This is the half of it that is
 * not Blender's, written by `process-assets.ts` as a JSON file the script
 * reads, so the clip cannot disagree with the runtime about either thing it
 * shares with it:
 *
 * - **The riding poses** it starts and ends on: `rider-pack.ts` §`packPose`'s
 *   joints — `bicycle.ts` §`riderJoints`, on the hoods — at crank angle 0,
 *   where the crash starts, and at half a turn, where it ends (#3022): a
 *   bicycle that fell to the rider's right has its cranks parked there
 *   (`bicycle.ts` §`drawnCrankAngle`, and `crash-look.ts` §`crashHeldShare`
 *   keeps them there until the rider is back on), so the feet the clip puts
 *   back on the pedals find them. And the hoods' stance, which every other
 *   moment's arms are solved with.
 * - **The timeline**: `delivery/crash-look.ts`' own fall, rise, lift, seat and
 *   end, so a moment named "as the fall ends" is at #2475's 0.45 s and not a
 *   copy of it; and the bicycle's lean on its side, so a moment the clip
 *   poses beside a bicycle part of the way up is posed against the roll the
 *   runtime draws there.
 *
 * Pure: no file and no rendering library.
 */

import {
  CRASH_FALL_SECONDS,
  CRASH_LEAN_RADIANS,
  CRASH_LIFT_AT_SECONDS,
  CRASH_LIFTED_SECONDS,
  CRASH_RISE_AT_SECONDS,
  CRASH_SEATED_SECONDS,
  CRASH_SECONDS,
} from '../../src/game/delivery/crash-look';

import { packPose, type PackPhase, type PackPose } from './rider-pack';

/** What `process_rider.py` makes the crash clip from. */
export interface RiderCrashPose {
  /** The riding joints at crank angle 0: where the clip starts. */
  readonly riding: PackPhase;
  /** The riding joints half a turn on, the cranks parked for a fall to the right: where it ends — #3022. */
  readonly mounted: PackPhase;
  readonly stance: PackPose['stance'];
  /** The leg the body is scaled to, as `RealisticRiderBelt` scales it. */
  readonly leg: number;
  /** How far over the fallen bicycle lies, in radians (`crash-look.ts` §`CRASH_LEAN_RADIANS`). */
  readonly lean: number;
  /** `crash-look.ts`' times, in seconds after the crash. */
  readonly fall: number;
  readonly riseAt: number;
  readonly liftAt: number;
  readonly lifted: number;
  readonly seated: number;
  readonly end: number;
}

export function riderCrashPose(): RiderCrashPose {
  const pose = packPose(2);
  const [riding, mounted] = pose.phases;
  if (riding === undefined || mounted === undefined) throw new Error('packPose returned no phase');
  return {
    riding,
    mounted,
    stance: pose.stance,
    leg: pose.leg,
    lean: CRASH_LEAN_RADIANS,
    fall: CRASH_FALL_SECONDS,
    riseAt: CRASH_RISE_AT_SECONDS,
    liftAt: CRASH_LIFT_AT_SECONDS,
    lifted: CRASH_LIFTED_SECONDS,
    seated: CRASH_SEATED_SECONDS,
    end: CRASH_SECONDS,
  };
}
