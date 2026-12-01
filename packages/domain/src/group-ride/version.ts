// SPDX-License-Identifier: Apache-2.0

/**
 * The version of the group ride's rules a ride was ridden under — #3303, epic
 * #3296, ADR 0101: kept with the ride (`@onyourleft/store`
 * §`RideFacts.groupRide`) beside its seed, so a ride is replayed under the
 * rules it was ridden with, as a race with AI bots is (ADR 0071 D-4.4).
 *
 * **Raise it with any change to what the line decides or how a bot rides**:
 * the plan (`plan.ts`), the rotation (`rotation.ts`), no-drop (`no-drop.ts`),
 * the step (`step.ts`), or the group's make-up where the ride builds it.
 *
 * - **1** (#3303): the line as first wired. No ride could press anything.
 * - **2** (#3307): the rider's pull-off press and sit-in choice are inputs to
 *   the rotation, and the kept ride lists them (`GroupRideFact.presses`), so
 *   a replay hands the line the presses it was ridden with.
 * - **3** (#3425): a line may be set up with a rider's pull of its own
 *   (`RotationSetup.riderPullMs`), and the first-ride walkthrough is: three
 *   bots and a 15 s pull, kept as `GroupRideFact.walkthrough`. A line set up
 *   without one rides exactly as under 2.
 * - **4** (#3420): the kind of ride (`drop.ts`). A drop ride holds its plan,
 *   warns a rider beyond the reach once and then has them `dropped`, out of
 *   the line's order until they are back on its last wheel; the kept ride
 *   names its kind (`GroupRideFact.kind`, absent for `no-drop`).
 * - **5** (#3421): a soft drop, the drop rules from a climb's start to its
 *   crest and the no-drop rules elsewhere; a dropped rider is waited for and
 *   regrouped for under the no-drop rules, and back in the line inside the
 *   reach during a regroup.
 * - **6** (#3500): after the rider presses pull off, the new front comes past
 *   them at the catch-up margin whatever they ride, rather than held in their
 *   shelter; a rider above that margin is seated last
 *   `ROTATION_RIDER_CHANGE_MOST_MS` into the change, so it completes in a
 *   bounded time at any power.
 * - **7** (#3499): a rider who overstays the front is passed by the member
 *   on their wheel 15 s (`ROTATION_RIDER_THROUGH_MS`) after the second ask, and
 *   drops in behind it; the bot on the wheel of a rider on their pull follows
 *   them no faster than the group's speed.
 * - **8** (#3501): a queued event whose moment has passed is dropped, not
 *   said late (`cues.ts` §`stillSo`), so a replay says the cues it was ridden
 *   with.
 * - **9** (#3424): the rider's *Slower* and *Faster* presses change the
 *   target mid-ride, and the plan is solved again for the rest of the ride
 *   from the press (`plan.ts` §`GroupPlanInput.fromOdometer`, `step.ts`
 *   §`retargetGroupRide`). Each kept press carries the target it set
 *   (`GroupRidePress.targetSpeed`), so a replay re-solves where the ride did.
 *   The solve is carried on over the simulation steps after the press, a
 *   fixed slice a step, so a replay takes the new plan on the same step. A
 *   plan solved at the start is the same, to the bit, as under version 2.
 */
export const GROUP_RIDE_CODE_VERSION = 9;
