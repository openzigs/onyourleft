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
 * - **9** (#3443): the rotation asks the rider on the front to pull off on a
 *   climb or a bend as on the level; only the changes the line starts, the
 *   next rider coming through among them, still wait for the road to clear.
 * - **10** (#3498): the rider's seat follows the road inside a rotating line, a
 *   rider is off the front only on a real break (clear of every bot by a bike
 *   length and the wheel band for 3 s), once per break, and a bot easing off
 *   a pull latches onto the last bot behind a rider who is up the road of it.
 *   A member coming through keeps the front until it is past the rider; a
 *   surge is a jump in the rider's power, so a steady effort is followed; and
 *   the sweep tows a rider on its wheel back up to the line (the owner's
 *   rulings of 2026-11-30).
 * - **11** (#3593, the owner's rulings of 2026-12-01): the line waits at once
 *   past 15 m and, inside it, only eases (by 8 % at most) for a gap that has
 *   kept opening for 5 s; its pace is a cruise share cut in steps on level
 *   road and never by a climb's regroup, with no speed given back for the
 *   gap; the speed asked moves by at most 3 % a second down and 2 % up; time
 *   spent waiting for a rider who is riding is booked, and a late group
 *   makes it up on level road by up to 18 % of its base power; and a rider
 *   off the front is back once they have been behind the front bot for 5 s.
 * - **12** (#3593, the owner's ruling and the ride of 2026-12-01): a soft
 *   wait and a set-off say nothing (`no-drop.ts` §`noDropWaitTold`), so
 *   `regroup` is selected only for a wait past 15 m, a stop or a regroup; a
 *   line sets off with the rider, from the ride's start and from a stop,
 *   asked no more than keeps it inside the wheel band of them for up to
 *   30 s; and with the rider on the front it is never asked less than they
 *   ride.
 * - **13** (#3593, the sample rides and the owner's decision of 2026-12-01):
 *   the plan's speed is carried into a slower road as a rider at the plan's
 *   power carries it, and its fall and the ease of a cut pace do not add; a
 *   set-off eases by 2.5 m/s a second at most; a drop ride sets off with the
 *   rider from its start; the front comes past a rider who has not eased at
 *   2 % over the speed asked, rides up to that speed while they are aside,
 *   and a rider it is not passing is seated 15 s into the change; a rider
 *   carried clear of the line (no lift in their power, or with no reading
 *   under its pace or losing speed, and no more than 15 m further clear
 *   than when first so) is on no break and has the front; and a climbing
 *   share already read goes for a rider gapped on the climb, no lower than
 *   8 % under their own speed.
 * - **14** (#3622, the owner's ruling of 2026-12-01 and ride of 2026-12-02):
 *   the cue selector tells the rider where to be. Two corrections,
 *   `move-up` and `drop-back`, for a rider on a wheel whose place on the
 *   road is not their seat for 3 s, at most once for a seat; and an event,
 *   `hold-place`, once for a pull-off whose bot stays beside the rider that
 *   long. The kept ride lists the two corrections with the others
 *   (`GroupRideFact.corrections`). Nothing a bot rides is changed: the line
 *   decides what it decided under 13.
 * - **15** (#3621, the owner's ruling of 2026-12-01): a paused ride freezes
 *   the whole group. While the recording under the ride is paused, by the
 *   rider or by the recorder's auto-pause, the line is not stepped: its
 *   clock, its bots, the rotation's and the cues' timers, the ledger and the
 *   log stand still, and it carries on from there when the ride resumes.
 *   Until now a paused ride was a rider who had stopped, and the line rode
 *   on, waited and booked it. A rider with no live power reading is still
 *   waited for, as under 13. (14 is #3622's, which changes the cues and no
 *   rule of the line.)
 * - **16** (#3631, the owner's request of 2026-12-02; 15 is #3635's): the
 *   rider may change their pull's length while they ride
 *   (`RotationView.riderPullMs`), for the pull running and every one after:
 *   the ask, its repeat and the come-through are measured from the new end.
 *   The kept ride lists each change with its length
 *   (`GroupRideFact.presses`, `pull-length`), so a replay could hand the
 *   line the lengths it was ridden with (none exists yet; a kept press is
 *   taken at the next decision window). A ride on which no length is changed is
 *   ridden as under 14, and no bot's pull is changed.
 * - **17** (#3655, the owner's ride of 2026-12-03; 15 is #3635's and 16 is
 *   #3631's): the cue selector says when the rider's turn is coming.
 *   `next-up` is said about ten seconds before the pull ahead of the rider
 *   ends, once for that pull, where it was said as they reached the second
 *   wheel; and a new event, `line-up`, is said for the pull change that
 *   makes the rider third, in a line of six or more. Raised as 8 was, so a
 *   replay says the cues it was ridden with: an event said in another window
 *   moves a correction kept beside it (`GroupRideFact.corrections`) a window
 *   on. Nothing a bot rides is changed: the line decides what it decided
 *   under 14.
 * - **18** (#3406 and #3542, merged together; 9 to 17 are the entries above,
 *   whatever number each branch first took): down a descent, the bots of a
 *   line that holds for a rider who stopped brake, for what sitting up cannot
 *   take, and stand at rest there (`step.ts`), where they coasted on down
 *   it; a line that holds for a rider who is riding does not. And the
 *   first-ride walkthrough ends when the rider is brought round by the
 *   hand-over of 7, rather than holding *Pull off now* (the app's
 *   `walkthrough.ts`): the line decides nothing new for that, but a
 *   walkthrough ride with a hand-over in it replays a different run of cues.
 * - **19** (#3410): a rider on the front who is under the group's speed but
 *   closing on it is not brought round as fading. At the end of a fade's
 *   dwell, a rider whose speed rose over it fast enough to be on the group's
 *   speed within 10 s at that rate (`ROTATION_FADE_CLOSING_WITHIN_MS`) starts
 *   a new dwell instead, as over a crest, where the group's speed steps up
 *   faster than anyone can follow. Not once the pull's grace is over: then
 *   the dwell running is the last, so the turn is never longer than the pull,
 *   its grace and one dwell (#4053). One gaining more slowly, or not at all,
 *   fades as under 17, so a ride on which nobody climbs to a crest on the
 *   front is ridden as under 18.
 * - **20** (#3543): a rider is measured from the line's tail, and a bot that
 *   is last ahead of them in the order but up the road of the bot ahead of
 *   it (a sweep let go, riding back to its seat, or any tail out of road
 *   order) is not that tail: the rider is measured from the nearest bot
 *   ahead of them in the order that is still up the road of them. Until now
 *   such a bot was the tail the window after its release, so a rider on the
 *   line's last wheel was off the back, the sweep was sent again, and the two
 *   flipped every window until it was back.
 * - **21** (#3442, the owner's ruling of 2026-12-09): the cue selector's
 *   `past-front` correction is also said to a rider aside after a pull who
 *   is more than the wheel band up the road of every bot of the line, the
 *   change's 10 s grace past. Their standing stays `with` and their role
 *   `drifting-back`: off the front is a real break (ADR 0101, 2026-12-01).
 *   Raised as 14 and 17 were, so a replay says the cues it was ridden with.
 *   Nothing a bot rides is changed: the line decides what it decided under
 *   20.
 * - **22** (#3424, ADR 0101's amendment of 2026-12-09): the rider may change
 *   the group's target while they ride, a step *Slower* or *Faster*. The plan
 *   is solved again for the road left from the rider's odometer at the press
 *   (on a loop, the lap) and taken once it is solved, and the ledger restarts
 *   at the press (`step.ts` §`retargetGroupRide`). The kept ride lists each
 *   change taken with the target it set and the ride time it was taken at
 *   (`GroupRideFact.presses`, `slower` and `faster`), so a replay hands the
 *   line the same plan on the same tick. A ride with no such press is ridden
 *   as under 21.
 * - **23** (#4061): a rider who has passed every bot of the line ahead of
 *   them but a tail out of road order (a sweep let go, still up the road of
 *   the line), and is more than the wheel band behind it, has passed the
 *   line, and is measured from the bot before that tail, which is behind
 *   them: they are `with` it. Until now they were measured from that tail,
 *   behind it, so the sweep was sent, and with it sweeping they were with the
 *   line again, a flip every window. A ride on which no rider passes the
 *   whole line that way is ridden as under 22.
 * - **24** (#3700): a line may be set up with the rider's pull chosen in the
 *   setup (*Your pull*, 10 s to 2 min by 10 s), as the walkthrough's 15 s is
 *   under 3 (`RotationSetup.riderPullMs`), and the kept ride names it
 *   (`GroupRideFact.riderPullSeconds`, absent for the rotation's own 30 s),
 *   so a replay hands the line the length its first turn was asked. A ride
 *   set up at 30 s is ridden as under 23.
 * - **25** (#3633, the owner's rulings of 2026-12-09; 24 is #3700's, PR
 *   #4086): the line at its real length. An odometer is the front wheel and
 *   a place is a bike and a wheel gap, 1.75 + 0.65 = 2.4 m
 *   (`spacing.ts` §`GROUP_LINE_SPACING_METRES`): the bots start that far
 *   apart, the wheel rule and every band read the open road between the
 *   wheels (`groupWheelGapM`), and the sweep rides one place ahead of the
 *   rider. The draft reads the same open road through one wrapper over the
 *   one draft call (`groupDraftFactors`), an overlapped wheel's shelter
 *   fading with the overlap and a rider aside in the line's draft; the
 *   model and the physics version are unchanged. A seat is gained front
 *   wheel to front wheel; off the front is clear of every bot by 3.4 m; the
 *   front waits for an easing rider to come back past the line's length,
 *   and no later than 25 s into the change (`rotation.ts`
 *   §`riderComePastFromMs`), a rider beside the last wheel is seated behind
 *   it once the change has had its most, rather than held aside for ever;
 *   the ease cue repeats every 15 s;
 *   and `hold-place` on the front is said only for a bot whose wheels
 *   overlap the rider's. A bot seated behind a rider in the line and not on
 *   its front, inside the wheel gap of its wheel, brakes off what sitting up cannot rather than ride
 *   through it, on any road, and one more than the reach up the road of its
 *   wheel on a climb eases back to it as a bot aside drifts back, never
 *   stopping in the road for it (#4114); off a climb it sits up and rolls on
 *   at no less than walking pace or its wheel's speed, the lower
 *   (`step.ts` §`GROUP_LEAST_ROLLING_MPS`), and the line comes to it. Every
 *   ride is ridden
 *   differently from 23.
 * - **26** (#3445, the owner's ruling of 2026-11-30; 25 is #3633's, PR
 *   #4116): the cue selector says `regroup` on a climb, as a time-critical
 *   event beside `pull-off` and `last-wheel` (`cues.ts` §`CUE_TIME_CRITICAL`),
 *   so a rider dropped on a climb is told the group is waiting. Raised as 14,
 *   17 and 21 were, so a replay says the cues it was ridden with. Nothing a
 *   bot rides is changed: the line decides what it decided under 25.
 * - **27** (#3486; 25 is #3633's, PR #4116, and 26 is #3445's, PR #4167):
 *   a first-ride walkthrough ridden to its end hands the ride to the speed
 *   the rider chose in the setup, re-planned for the road left from the
 *   rider's odometer at its end as a *Faster* press is (22), and the kept
 *   ride lists it (`GroupRideFact.presses`, `chosen-speed`, with the target
 *   it set and when it was taken), so a replay hands the line the same plan
 *   on the same tick. A ride that is not a walkthrough, or one the rider sat
 *   in on, is ridden as under 26.
 */
export const GROUP_RIDE_CODE_VERSION = 27;
