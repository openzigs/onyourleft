// SPDX-License-Identifier: Apache-2.0

/**
 * **The paceline rotation, for one line** — #3299, epic #3296, ADR 0101
 * (#3297, Proposed).
 *
 * Who is on the front, when a pull ends, the pull-off, the drift back and the
 * latch onto the last wheel. One pure, seeded function, {@link stepRotation},
 * which **decides once per decision window** ({@link ROTATION_WINDOW_MS},
 * ADR 0067 D-6): a step inside a window returns the last window's decision
 * unchanged, so the tick rate changes nothing. A pull-off press that arrives
 * inside a window is held for the next one, not lost.
 *
 * ## The phases (`roles.ts`)
 *
 * | From | To | When |
 * |---|---|---|
 * | `forming` | `steady` | every gap is inside the wheel band, or {@link ROTATION_FORMING_MOST_MS} has passed |
 * | `steady` | `changing` | a bot's pull timer ends or it is tired; the rider presses pull off; the rider fades on the front |
 * | `changing` | `latching` | the old front rider is behind the wheel they latch onto ({@link latchWheelOf}) |
 * | `latching` | `steady` | the old front rider's gap to that wheel is inside the wheel band; they are seated behind it |
 * | `waiting`, `regrouping` | — | `no-drop.ts` (#3301) moves the line into and out of them; here they hold |
 *
 * ## A bot's pull
 *
 * Its length is fixed when it reaches the front: {@link ROTATION_BOT_PULL_MS}
 * times its strength (its critical power over the line's mean, held to
 * {@link ROTATION_PULL_STRENGTH_LEAST} – {@link ROTATION_PULL_STRENGTH_MOST}),
 * times what is left of its reserve (`lap-race/wbal.ts`, read, not copied),
 * times a seeded variation of ±{@link ROTATION_PULL_VARIATION}. It ends early
 * when the bot is tired: exhausted, or under {@link ROTATION_TIRED_WBAL_SHARE}
 * of its W′. **Every bot pulls at the same speed**, the group's, and a bot
 * arriving on the front does not lift: in its first window there it is asked
 * for the speed the group rode in the window before. A bot aside eases by
 * {@link ROTATION_EASE_SHARE} so the line passes.
 *
 * **No pull change starts** on a bend tighter than
 * {@link ROTATION_BEND_RADIUS_METRES} or from {@link ROTATION_CLIMB_HOLD_METRES}
 * before a climb to its crest. A change due there is deferred, not dropped: its
 * cause still holds when the hold lifts, so it starts in the first window after.
 *
 * ## The rider's pull
 *
 * The rider reaches the front as any member does. Their pull's target is
 * {@link ROTATION_RIDER_PULL_MS}, or {@link RotationSetup.riderPullMs} where the
 * line was set up with one (#3425: the first-ride walkthrough's short pull); at it the rotation asks for a pull-off
 * (`pull-off-due`), and once more {@link ROTATION_RIDER_GRACE_MS} later
 * (`pull-off-repeat`), and never again in that pull. The rider may press pull
 * off at any time, and the line comes round at once. With no press, a rider
 * whose speed is under the group's by {@link ROTATION_FADE_MARGIN_MPS} for
 * {@link ROTATION_FADE_DWELL_MS} is brought round anyway. Neither a press nor a
 * fade is held by a bend or a climb: nobody is kept on the front. **Nor are
 * the two asks** (#3443): on a climb a rider whose pull's time is up is told
 * to pull off as on the level, so one who waits to be told is not left
 * pulling to the crest.
 *
 * **A rider who overstays is brought round by the next rider** (#3499, owner
 * ruling of 2026-11-29). {@link ROTATION_RIDER_THROUGH_MS} after the second
 * ask, a rider still on the front who has neither pressed nor faded is passed
 * as in a real paceline: the member on their wheel takes the front and a pull
 * of its own (`coming-through`), and the rider drops in behind it, on the
 * second seat where the road has them, and not at the back. A bend or a climb
 * holds it, as it holds every change.
 *
 * **The rider may change their pull's length while they ride** (#3631, the
 * owner's request of 2026-12-02): {@link RotationView.riderPullMs} is the
 * length they have chosen now, read at each window. A change is the target of
 * every pull of theirs from then on, and **of the pull running**, whose end
 * is moved ({@link retimed}): the asks, the grace and the come-through are all
 * measured from that end, so they move with it. A longer pull whose new end
 * is still to come is asked for afresh at it, whatever was asked before; a
 * shorter one whose new end is already past ends now, and is asked for in
 * this window, so a rider is never brought round the moment they shorten it.
 * **No bot's pull is changed**: a bot's is drawn when it reaches the front,
 * from its own strength and reserve and the line's seed.
 *
 * **A rider gaining on the group's speed is closing, not fading** (#3410). Over
 * a crest the group's speed (the plan's, for the road under the front) steps
 * up at once, from about 20 to about 48 km/h on the harness's rolling course,
 * and nobody on the front can follow a step like that. So the dwell is judged
 * on what the rider did over it: one whose speed rose over the dwell fast
 * enough to be on the group's speed within
 * {@link ROTATION_FADE_CLOSING_WITHIN_MS} at that rate was closing, and starts
 * a new dwell from there instead of being brought round. A rider who stops
 * gaining while still under is brought round at the end of the dwell that
 * shows it. The gain is read over the dwell and not window by window, so a
 * speed that wavers is not taken for closing. The comparison is with the
 * rider's own speed and not with the line behind them, because the member
 * behind rides the rider's wheel: it slows when they do, and could never show
 * them fading. **Once the pull's grace is over, closing starts no new dwell**
 * (the owner's ruling of 2026-12-09, #4053): the dwell running is the last,
 * so a rider who keeps closing is brought round no later than the pull, its
 * grace and one dwell, as a rider who fades is.
 *
 * A rider who sits in is never put on the front: the bot behind them pulls
 * through in their place. **A rider never has to signal anything to stay in
 * the group**: one who holds a wheel and does nothing else only ever holds the
 * line's own roles.
 *
 * ## What it reads, and what it does not
 *
 * Odometer distances, speeds, the bots' reserves, two facts about the road
 * ahead and the rider's press and sit-in choice. **No lateral position**
 * enters (ADR 0038 D-3.4): a member drawn to the side is simply somewhere in
 * the odometer order. It returns roles, the speed each bot is asked to ride
 * and {@link RotationRequest} facts for the cue selector (#3302), never a
 * sentence, never a power, and nothing that reaches a trainer.
 *
 * ## Only `+ − × ÷`, `min` and `max` (ADR 0067 D-5.2)
 *
 * No clock, no `Math.random`, no exponential: draws come from the line's seed
 * through the lap race's own generator, so a room could run this later.
 * `rotation.test.ts` scans this file for anything else.
 *
 * Every number here is *proposed*: a feel parameter for the harness (#3309)
 * and the owner's ride, not a sourced value.
 */

import { BOT_TACTICS_WINDOW_MS } from '../lap-race/archetype';
import { nextUnit, raceRandom, type RaceRandom } from '../lap-race/random';
import { BOT_TACTIC_WHEEL_FURTHEST_METRES } from '../lap-race/tactics';
import type { BotCapacity, BotEnergy } from '../lap-race/wbal';
import { GroupRideError } from './errors';
import { lineRoles, unknownValue, type LinePhase, type RiderRole } from './roles';
import { GROUP_LINE_SPACING_METRES, groupWheelGapM } from './spacing';

/** The length of a decision window, ms of ride time: the lap-race bots' **1 s**. */
export const ROTATION_WINDOW_MS = BOT_TACTICS_WINDOW_MS;

/** The longest the line may take to form before it rotates, ms: **60 s**. */
export const ROTATION_FORMING_MOST_MS = 60_000;

/**
 * A gap to the wheel ahead this or less is on the wheel: the bots' **1 m**
 * band, of open road between the wheels (#3633, `spacing.ts` §`groupWheelGapM`).
 */
export const ROTATION_WHEEL_BAND_METRES = BOT_TACTIC_WHEEL_FURTHEST_METRES;

/** A bot of the line's mean strength, with a full reserve, pulls this long, ms: **30 s**. */
export const ROTATION_BOT_PULL_MS = 30_000;

/** The least a bot's strength may scale its pull by: **0.5**. */
export const ROTATION_PULL_STRENGTH_LEAST = 0.5;

/** The most a bot's strength may scale its pull by: **1.5**. */
export const ROTATION_PULL_STRENGTH_MOST = 1.5;

/** A bot's pull varies by up to this share either way, from the seed: **10 %**, so the line is no metronome. */
export const ROTATION_PULL_VARIATION = 0.1;

/** A bot on the front with less than this share of its W′ left is tired, and pulls off: **a quarter**. */
export const ROTATION_TIRED_WBAL_SHARE = 0.25;

/** A bot aside eases by this share of the group's speed so the line passes: **12 %**. */
export const ROTATION_EASE_SHARE = 0.12;

/** A bot latching on rides this share above the line's speed to close the gap: **12 %**, the ease it gave up. */
export const ROTATION_CATCH_UP_SHARE = 0.12;

/**
 * A rider latching on has this gap or less to the last wheel, metres of open
 * road between the wheels (#3633), to be on it: **5 m**. A bot can be asked to close up and the rider cannot, so
 * their band is wider (ADR 0101 draft, #3326: up to 5 m is ordinary latching).
 */
export const ROTATION_RIDER_WHEEL_BAND_METRES = 5;

/** The rider's pull's target, ms: **30 s**. */
export const ROTATION_RIDER_PULL_MS = 30_000;

/** After the target, the pull-off is asked for once more this much later, ms: **10 s**. */
export const ROTATION_RIDER_GRACE_MS = 10_000;

/**
 * How long after the second ask the next rider comes through, ms: **15 s**,
 * the owner's "about 15 s" (#3499). Pull, grace and this: a rider who never
 * presses and never fades is on the front for at most 55 s and a window.
 */
export const ROTATION_RIDER_THROUGH_MS = 15_000;

/**
 * How far over the group's speed a rider on their pull may ride and still be
 * followed, m/s: **2 km/h**, the surge cue's band (`cues.ts`
 * §`CUE_SURGE_MPS`). Past it for {@link ROTATION_FADE_DWELL_MS} the rider is
 * surging: the bot on their wheel holds the group's speed, the rider gaps off
 * the front, and the line holds the plan (#3499). A crest's few seconds over
 * it are followed.
 */
export const ROTATION_FRONT_FOLLOW_MPS = 2 / 3.6;

/**
 * How long the rider's own recent power is averaged over, ms: **30 s**, a
 * rider's pull (#3498, the owner's ruling of 2026-11-30). A surge is a jump
 * in the rider's power over this average, not their speed over the group's:
 * a rider who holds a steady 200 W above the group's speed is followed.
 */
export const ROTATION_SURGE_MEAN_MS = 30_000;

/**
 * How far over their own recent average a rider's power must be for a surge
 * to begin, as a share of that average: **a fifth** (#3498, the owner's
 * ruling of 2026-11-30). A wheel-holder who lifts 4 km/h on the front, the
 * harness's `surger`, rides about twice what they rode on the wheel; a steady
 * effort is the same power on the wheel and on the front. Read with
 * {@link ROTATION_FRONT_FOLLOW_MPS}, and held through
 * {@link ROTATION_FADE_DWELL_MS}, so a second's spike is not a surge.
 */
export const ROTATION_SURGE_JUMP_SHARE = 0.2;

/**
 * A pull change with the rider aside is over this long after it began, ms:
 * **30 s** (#3500). A rider who has not come back behind the last wheel by
 * then, at any power, is counted off the front and takes the last seat; the
 * new front stays on it. One who eases as asked is back in about 3 s.
 */
export const ROTATION_RIDER_CHANGE_MOST_MS = 30_000;

/**
 * How long after their grace a rider aside whom the front is not passing is
 * given before they are seated, ms: **5 s** (#3593). The front comes past a
 * rider who has not eased at a small margin over the speed asked
 * (`step.ts` §`GROUP_COME_PAST_SHARE`), which until #3593 was the catch-up
 * share: it took the line 5 % over its pace to pass a rider who held its
 * speed in its shelter, after every pull of theirs. A rider it is not
 * passing at that margin cannot be passed without the other, so they are
 * counted off now and not at {@link ROTATION_RIDER_CHANGE_MOST_MS}, and the
 * road seats them from there (`no-drop.ts` §1). One who eases as they are
 * asked is behind the line long before.
 */
export const ROTATION_RIDER_UNPASSED_MS = 5_000;

/**
 * The latest into a change the front starts to come past the rider aside, ms:
 * **25 s**, {@link ROTATION_RIDER_CHANGE_MOST_MS} less
 * {@link ROTATION_RIDER_UNPASSED_MS}, so that it has 5 s to pass them before
 * they are counted off. (Twenty seconds, which gave it ten, took two gated
 * marks of the harness under their pass marks.) Without it a full line at under about 34 km/h, or any
 * line of three or more on a climb, waited out the whole change for a rider who
 * eased too little, and the come-past never began (#3633, review).
 */
export const ROTATION_RIDER_COME_PAST_LATEST_MS =
  ROTATION_RIDER_CHANGE_MOST_MS - ROTATION_RIDER_UNPASSED_MS;

/**
 * How long into a change the rider aside has to come back past the line
 * before the front comes past them, ms (#3500, #3633): the grace,
 * {@link ROTATION_RIDER_GRACE_MS}, or the time a rider who eases as asked
 * takes to come back past `members` riders of the line at its real length,
 * whichever is longer. A rider who eases loses their speed over some seconds,
 * in the line's shelter (`spacing.ts` §`groupDraftFactors`), so is counted at
 * half {@link ROTATION_EASE_SHARE} of `speedMps`, the front's: past five at
 * 30 km/h, 12 m, 24 s, where 12 % would be 12 s; past three, 14 s; past one or
 * two, the grace. A rider who holds the front's speed aside is not easing,
 * and is seated {@link ROTATION_RIDER_UNPASSED_MS} after the grace as before:
 * the front comes past only one who eases, but too little. Never later than
 * {@link ROTATION_RIDER_COME_PAST_LATEST_MS}.
 */
export function riderComePastFromMs(members: number, speedMps: number): number {
  const easedMps = (ROTATION_EASE_SHARE / 2) * speedMps;
  return Math.min(
    ROTATION_RIDER_COME_PAST_LATEST_MS,
    Math.max(
      ROTATION_RIDER_GRACE_MS,
      easedMps > 0 ? (1_000 * members * GROUP_LINE_SPACING_METRES) / easedMps : 0,
    ),
  );
}

/**
 * A rider aside within this share of the front's speed is not being passed:
 * **3 %** (#3593), a little over the margin the front comes past at. At
 * that margin a rider who holds the line's own speed is passed by a line of
 * seven in about half a minute, which is the bound itself.
 */
export const ROTATION_RIDER_UNPASSED_SHARE = 0.03;

/** A rider on the front this far under the group's speed is fading, m/s: **1.5 km/h**. */
export const ROTATION_FADE_MARGIN_MPS = 1.5 / 3.6;

/** A rider fading on the front this long is brought round, ms: **5 s**. */
export const ROTATION_FADE_DWELL_MS = 5_000;

/**
 * A rider on the front was closing on the group's speed, and not fading, when
 * at the rate their speed rose over a fade's dwell they would be on the
 * group's speed within this long, ms: **10 s**, two dwells (#3410). A rider
 * whose speed did not rise was not closing, however short of it they are.
 *
 * Read against how far they still have to go, and not as a least rate of
 * gain: a rider far under the group who gains a little gains on nobody. The
 * harness's steady rider, coming over the hilly course's crest, would be on
 * the group's speed in 6 s; #3593's rider at a quarter of the group's power,
 * gaining on the level after a climb, in 17 s, and the line that waits for
 * them has to have them back inside 20 s, so their dwell is a fade. A least
 * rate of 0.05 m/s², the rule this replaced, read that rider as closing.
 *
 * **Its margin** (#4053), measured on the rules' version 22 over every
 * scripted rider of the harness on its three courses, at its seed: the
 * dwells read as closing would be on the group's speed in 2.7 to 8.9 s
 * (`effort-200` on the hilly course the nearest, 11 % under this), and the
 * dwells read as fading, still within the pull's grace, in 23.8 s or more
 * (`fixed-power` on the hilly course). Anywhere from about 9 to 23 s, no
 * harness ride decides otherwise. `weak`'s descent dwells, read at 9.4 s at
 * the re-review of PR #3450, read 6.0 and 7.1 s here. No mark gates this margin: a
 * change to the rotation that moves a dwell across it changes the rides
 * without a mark seeing it, so measure it again with such a change.
 */
export const ROTATION_FADE_CLOSING_WITHIN_MS = 10_000;

/** No pull change starts this close before a climb, metres, nor on it: **300**. */
export const ROTATION_CLIMB_HOLD_METRES = 300;

/** No pull change starts on a bend tighter than this radius, metres: **25**. */
export const ROTATION_BEND_RADIUS_METRES = 25;

/** The fewest members a line rotates with. */
export const ROTATION_LINE_LEAST = 2;

/** The most members a line holds: seven bots and the rider (ADR 0101 question 3, proposed). */
export const ROTATION_LINE_MOST = 8;

/** A member of the line: a bot, with its capacity fixed at the start, or the rider. */
export type LineMember =
  | { readonly id: string; readonly kind: 'bot'; readonly capacity: BotCapacity }
  | { readonly id: string; readonly kind: 'rider' };

/** A line at its start. */
export interface RotationSetup {
  /** The members, front first, in the order they roll out. */
  readonly line: readonly LineMember[];
  /** The line's seed: every pull's variation is drawn from it and nothing else. */
  readonly seed: number;
  /** The ride time it starts at, ms. */
  readonly atMs: number;
  /**
   * The rider's pull's target, ms, for the whole ride (#3425); absent,
   * {@link ROTATION_RIDER_PULL_MS}, and the line is exactly as it was before
   * the field existed. At least one decision window.
   */
  readonly riderPullMs?: number;
}

/** Where a member is, along the road only. */
export interface MemberView {
  /** Odometer, metres. */
  readonly distanceM: number;
  /** Speed, m/s. */
  readonly speedMps: number;
}

/** What the rotation reads, once per decision window. */
export interface RotationView {
  /** Ride time, ms. Time is an input: nothing here reads a clock. */
  readonly atMs: number;
  /** The group's speed now, m/s: what the plan (#3298) asks of the line. */
  readonly groupSpeedMps: number;
  /** Every member's odometer and speed, by id. */
  readonly members: Readonly<Record<string, MemberView>>;
  /** Every bot's reserve now, by id (`lap-race/wbal.ts`). */
  readonly energy: Readonly<Record<string, BotEnergy>>;
  /**
   * Metres to the next climb's start from the front, 0 from a climb's start to
   * its crest, `null` with none ahead: `lineClimbAheadM` (`climb-ahead.ts`).
   * Not `courseHillsAhead` alone, which reports no climb in one's last 200 m (#3348).
   */
  readonly climbAheadM: number | null;
  /** The tightest bend radius on the road just ahead, metres, `null` where it is straight. */
  readonly bendRadiusM: number | null;
  /**
   * The rider's power now, watts; absent or `null` with no reading (#3498, the
   * owner's ruling of 2026-11-30). Read only to tell a surge, a jump over the
   * rider's own recent average, from a steady effort. A reading that is not a
   * finite number of watts of at least zero is no reading. With none the
   * surge is read on speed alone, as #3499 had it.
   */
  readonly riderPowerWatts?: number | null;
  /** Whether the rider pressed pull off since the last step. */
  readonly riderSignal: boolean;
  /** Whether the rider has chosen to sit in. */
  readonly riderSittingIn: boolean;
  /**
   * The length the rider has chosen for their pull now, ms (#3631); absent,
   * the line's own: {@link RotationSetup.riderPullMs}, or
   * {@link ROTATION_RIDER_PULL_MS}. At least one decision window. Read at each
   * window: where it is not the length the line has, the line takes it, for
   * the rider's pull running and for every one after. @see retimed
   */
  readonly riderPullMs?: number;
}

/** A fact for the cue selector (#3302): never a sentence. */
export type RotationRequest =
  /** The rider's pull has reached its target: a pull-off is asked for. */
  | { readonly kind: 'pull-off-due' }
  /** The one repeat of that ask, after the grace. */
  | { readonly kind: 'pull-off-repeat' }
  /** The rider overstayed: the member on their wheel takes the front past them (#3499). */
  | { readonly kind: 'coming-through' };

/** The pull running on the front. */
export interface RotationPull {
  readonly by: string;
  readonly fromMs: number;
  /** When a bot's pull ends, or when the rider's reaches its target. */
  readonly endsAtMs: number;
  /** How many pull-off asks the rider has had in this pull: at most two. */
  readonly asked: 0 | 1 | 2;
  /** Since when the rider on the front has been fading, or `null`: the start of the dwell running. */
  readonly fadingSinceMs: number | null;
  /** The rider's speed at {@link fadingSinceMs}, m/s, or `null`: what their gain over the dwell is read from (#3410). */
  readonly fadingFromMps: number | null;
  /**
   * Since when a rider on the front has been over the group's speed by
   * {@link ROTATION_FRONT_FOLLOW_MPS}, or `null`; always `null` for a bot.
   * Held for {@link ROTATION_FADE_DWELL_MS} it is a surge, which the line
   * does not follow (#3499).
   */
  readonly surgingSinceMs: number | null;
  /**
   * The rider a member who came through (#3499) is still coming past: set on
   * the pull that `coming-through` starts, and gone once the member is up
   * the road of them (#3498). Until then the rider's seat does not follow
   * the road past it (`no-drop.ts`), so the hand-over completes. Absent on
   * every other pull.
   */
  readonly comingPast?: string;
}

/** A line's whole state between windows: plain data. */
export interface RotationState {
  readonly phase: LinePhase;
  /** The members as the line was set up: their kinds and capacities. */
  readonly line: readonly LineMember[];
  /**
   * The rider's pull's target, ms: {@link RotationSetup.riderPullMs}, or the
   * length the rider last chose while riding (#3631). Absent until one of
   * them names a length; absent, it is {@link ROTATION_RIDER_PULL_MS}. Once
   * the rider has changed it, it stays present, a change back to the default
   * included: read it through `?? ROTATION_RIDER_PULL_MS`, never by presence.
   */
  readonly riderPullMs?: number;
  /** The line, front first, without the member aside. */
  readonly order: readonly string[];
  /** The old front member, out of the line while it drifts back and latches on, or `null`. */
  readonly aside: string | null;
  readonly pull: RotationPull | null;
  readonly startedAtMs: number;
  /** The first instant the next decision may be made at. */
  readonly nextWindowAtMs: number;
  /** The instant of the last decision, or `null` before the first. */
  readonly decidedAtMs: number | null;
  /** The group's speed in the last window, m/s, or `null` before the first. */
  readonly groupSpeedMps: number | null;
  /** A pull-off press held from inside a window for the next decision. */
  readonly signalPending: boolean;
  readonly random: RaceRandom;
  /** The last decision's roles, returned unchanged inside a window. */
  readonly roles: Readonly<Record<string, RiderRole>>;
  /** The last decision's speed for each bot, m/s. */
  readonly demands: Readonly<Record<string, number>>;
  /**
   * The rider's power averaged over {@link ROTATION_SURGE_MEAN_MS}, watts,
   * from the readings at each window (#3498). Absent before the first reading.
   */
  readonly riderPowerMeanWatts?: number;
}

/** One step's answer. */
export interface RotationStep {
  readonly state: RotationState;
  /** Every member's role. */
  readonly roles: Readonly<Record<string, RiderRole>>;
  /** The speed each bot is asked to ride, m/s, by id. Never the rider's: their physics is their own. */
  readonly demands: Readonly<Record<string, number>>;
  /** Facts made in this window, for the cue selector; empty inside a window. */
  readonly requests: readonly RotationRequest[];
}

const outOfRange = (what: string): GroupRideError => new GroupRideError('view-out-of-range', what);

const finite = (value: number): boolean => Number.isFinite(value);

function riderIdOf(line: readonly LineMember[]): string | null {
  return line.find((member) => member.kind === 'rider')?.id ?? null;
}

function checkLine(line: readonly LineMember[]): void {
  const ids = new Set(line.map((member) => member.id));
  const riders = line.filter((member) => member.kind === 'rider').length;
  const badBot = line.some(
    (member) =>
      member.kind === 'bot' &&
      !(
        finite(member.capacity.cpWatts) &&
        member.capacity.cpWatts > 0 &&
        finite(member.capacity.wPrimeJoules) &&
        member.capacity.wPrimeJoules > 0
      ),
  );
  if (
    line.length < ROTATION_LINE_LEAST ||
    line.length > ROTATION_LINE_MOST ||
    ids.size !== line.length ||
    line.some((member) => member.id.length === 0) ||
    riders > 1 ||
    badBot
  ) {
    throw new GroupRideError(
      'line-invalid',
      'a line holds two to eight members with distinct ids, at most one rider, and bots with a critical power and W prime above zero',
    );
  }
}

/** The line at its start: `forming`, the order as given, no pull yet. */
export function startRotation(setup: RotationSetup): RotationState {
  checkLine(setup.line);
  if (!Number.isSafeInteger(setup.seed)) {
    throw new GroupRideError('seed-not-integer', 'a line seed must be a whole number');
  }
  if (!finite(setup.atMs)) throw outOfRange('a line start must be a finite number of milliseconds');
  const { riderPullMs } = setup;
  if (riderPullMs !== undefined && !(finite(riderPullMs) && riderPullMs >= ROTATION_WINDOW_MS)) {
    throw outOfRange("a rider's pull must be a finite number of milliseconds, a window or more");
  }
  const order = setup.line.map((member) => member.id);
  return {
    phase: 'forming',
    line: setup.line,
    // Absent unless named, so a line set up without one is `main`'s to the field.
    ...(riderPullMs === undefined ? {} : { riderPullMs }),
    order,
    aside: null,
    pull: null,
    startedAtMs: setup.atMs,
    nextWindowAtMs: setup.atMs,
    decidedAtMs: null,
    groupSpeedMps: null,
    signalPending: false,
    random: raceRandom(setup.seed),
    roles: lineRoles({
      order,
      aside: null,
      phase: 'forming',
      riderId: riderIdOf(setup.line),
      sittingIn: false,
    }),
    demands: {},
  };
}

function checkView(state: RotationState, view: RotationView): void {
  if (!finite(view.atMs)) throw outOfRange('a view time must be a finite number of milliseconds');
  if (state.decidedAtMs !== null && view.atMs < state.decidedAtMs) {
    throw new GroupRideError(
      'instant-out-of-order',
      'a view time must not be before the last decision',
    );
  }
  if (!(finite(view.groupSpeedMps) && view.groupSpeedMps >= 0)) {
    throw outOfRange('a group speed must be a finite number of metres a second of at least zero');
  }
  for (const member of state.line) {
    const seen = view.members[member.id];
    if (!(seen && finite(seen.distanceM) && finite(seen.speedMps) && seen.speedMps >= 0)) {
      throw outOfRange('every member needs a finite odometer and a finite speed of at least zero');
    }
    if (member.kind !== 'bot') continue;
    const energy = view.energy[member.id];
    if (!(
      energy &&
      finite(energy.wbalJoules) &&
      energy.wbalJoules >= 0 &&
      energy.wbalJoules <= member.capacity.wPrimeJoules
    )) {
      throw outOfRange('every bot needs a W prime balance from zero to its W prime');
    }
  }
  if (view.climbAheadM !== null && !(finite(view.climbAheadM) && view.climbAheadM >= 0)) {
    throw outOfRange('the metres to a climb must be finite and at least zero, or null');
  }
  if (view.bendRadiusM !== null && !(finite(view.bendRadiusM) && view.bendRadiusM > 0)) {
    throw outOfRange('a bend radius must be finite and above zero, or null');
  }
  const { riderPullMs } = view;
  if (riderPullMs !== undefined && !(finite(riderPullMs) && riderPullMs >= ROTATION_WINDOW_MS)) {
    throw outOfRange("a rider's pull must be a finite number of milliseconds, a window or more");
  }
}

/**
 * `state` with the length the rider has chosen for their pull at `view`
 * (#3631), where it is not the length the line has. Their pull running is
 * moved with it:
 *
 * - its new end is **still to come**: it ends there, and is asked for there
 *   afresh, whatever was asked at the old end;
 * - its new end is **already past** and nothing has been asked: it ends now,
 *   so the ask is this window's, and the grace and the come-through
 *   ({@link ROTATION_RIDER_GRACE_MS}, {@link ROTATION_RIDER_THROUGH_MS}) are
 *   counted from now and not from an end long gone;
 * - its new end is already past and the rider **has been asked**: nothing
 *   moves, since the pull is already over and its asks are under way.
 *
 * A bot's pull is never touched, and nor is the generator.
 */
function retimed(state: RotationState, view: RotationView): RotationState {
  const chosen = view.riderPullMs;
  if (chosen === undefined || chosen === (state.riderPullMs ?? ROTATION_RIDER_PULL_MS)) {
    return state;
  }
  const { pull } = state;
  if (pull === null || pull.by !== riderIdOf(state.line)) return { ...state, riderPullMs: chosen };
  const endsAtMs = pull.fromMs + chosen;
  if (endsAtMs > view.atMs) {
    return { ...state, riderPullMs: chosen, pull: { ...pull, endsAtMs, asked: 0 } };
  }
  return pull.asked === 0
    ? { ...state, riderPullMs: chosen, pull: { ...pull, endsAtMs: view.atMs } }
    : { ...state, riderPullMs: chosen };
}

/** A member's odometer in `view`, checked present by {@link checkView}. */
function distanceOf(view: RotationView, id: string): number {
  return (view.members[id] as MemberView).distanceM;
}

/**
 * The wheel a member who has pulled off latches onto (#3498): the last member
 * of the line that holds together, and never a rider who is not on its last
 * wheel. From the front back, the line holds together while each member is
 * within the rider's wheel band ({@link ROTATION_RIDER_WHEEL_BAND_METRES}) of
 * the one ahead, so a rider off the back, and the bot gone back to sweep for
 * them, are not its end: the member who pulled off latches onto the last bot
 * of the line ahead of them and does not drift back to a rider who has lost
 * the wheel. Nor onto a rider at the back who is more than the wheel band up
 * the road of the member ahead of them: then it is that member, so a bot
 * easing off a pull never sprints up to a rider ahead of it, nor through them.
 * `step.ts` rides the aside bot by the same answer.
 */
export function latchWheelOf(
  order: readonly string[],
  members: Readonly<Record<string, MemberView>>,
  riderId: string | null,
): string {
  const at = (id: string): number => (members[id] as MemberView).distanceM;
  let end = 0;
  while (
    end + 1 < order.length &&
    groupWheelGapM(at(order[end] as string), at(order[end + 1] as string)) <=
      ROTATION_RIDER_WHEEL_BAND_METRES
  ) {
    end += 1;
  }
  const last = order[end] as string;
  if (last !== riderId || end === 0) return last;
  const before = order[end - 1] as string;
  return at(last) > at(before) + ROTATION_WHEEL_BAND_METRES ? before : last;
}

/** Whether every gap from one member to the next in `order` is on the wheel. */
function closedUp(view: RotationView, order: readonly string[]): boolean {
  return order.every(
    (id, at) =>
      at === 0 ||
      groupWheelGapM(distanceOf(view, order[at - 1] as string), distanceOf(view, id)) <=
        ROTATION_WHEEL_BAND_METRES,
  );
}

/** `order` with a sitting-in rider moved off the front, behind the member who pulls through. */
function seated(order: readonly string[], riderId: string | null, sittingIn: boolean): string[] {
  const seats = [...order];
  if (sittingIn && seats.length > 1 && seats[0] === riderId) {
    seats[0] = seats[1] as string;
    seats[1] = riderId;
  }
  return seats;
}

/**
 * How long a bot's pull is planned to be before its seeded variation, ms:
 * {@link ROTATION_BOT_PULL_MS} times its strength (its critical power over the
 * bots' mean, held to {@link ROTATION_PULL_STRENGTH_LEAST} –
 * {@link ROTATION_PULL_STRENGTH_MOST}) times what is left of its reserve.
 * {@link startPull} draws the pull from it; `turn-ahead.ts` (#3655) reads it
 * for the pulls still ahead of the rider. With no `energy`, a full reserve.
 * `0` for an id that is not a bot of `line`.
 */
export function botPullPlannedMs(
  line: readonly LineMember[],
  id: string,
  energy?: BotEnergy,
): number {
  const member = line.find((each) => each.id === id);
  if (member?.kind !== 'bot') return 0;
  let total = 0;
  let bots = 0;
  for (const each of line) {
    if (each.kind !== 'bot') continue;
    total += each.capacity.cpWatts;
    bots += 1;
  }
  const strength = Math.min(
    ROTATION_PULL_STRENGTH_MOST,
    Math.max(ROTATION_PULL_STRENGTH_LEAST, member.capacity.cpWatts / (total / bots)),
  );
  const reserve = energy === undefined ? 1 : energy.wbalJoules / member.capacity.wPrimeJoules;
  return ROTATION_BOT_PULL_MS * strength * (0.5 + 0.5 * reserve);
}

/** A pull for whoever is at the front of `order` from `atMs`, with the generator after any draw. */
function startPull(
  state: RotationState,
  view: RotationView,
  front: string,
  random: RaceRandom,
): { readonly pull: RotationPull; readonly random: RaceRandom } {
  const member = state.line.find((each) => each.id === front) as LineMember;
  if (member.kind === 'rider') {
    return {
      pull: {
        by: front,
        fromMs: view.atMs,
        endsAtMs: view.atMs + (state.riderPullMs ?? ROTATION_RIDER_PULL_MS),
        asked: 0,
        fadingSinceMs: null,
        fadingFromMps: null,
        surgingSinceMs: null,
      },
      random,
    };
  }
  const { value, next } = nextUnit(random);
  const variation = 1 + ROTATION_PULL_VARIATION * (2 * value - 1);
  const length = botPullPlannedMs(state.line, front, view.energy[front]) * variation;
  return {
    pull: {
      by: front,
      fromMs: view.atMs,
      endsAtMs: view.atMs + length,
      asked: 0,
      fadingSinceMs: null,
      fadingFromMps: null,
      surgingSinceMs: null,
    },
    random: next,
  };
}

/** Whether a bot on the front is tired: exhausted, or under {@link ROTATION_TIRED_WBAL_SHARE} of W′. */
function tired(state: RotationState, view: RotationView, id: string): boolean {
  const member = state.line.find((each) => each.id === id);
  if (member?.kind !== 'bot') return false;
  const energy = view.energy[id] as BotEnergy;
  return (
    energy.exhausted || energy.wbalJoules < ROTATION_TIRED_WBAL_SHARE * member.capacity.wPrimeJoules
  );
}

/** Whether the road ahead holds a pull change: a tight bend, or a climb close ahead or under the front. */
function held(view: RotationView): boolean {
  return (
    (view.climbAheadM !== null && view.climbAheadM <= ROTATION_CLIMB_HOLD_METRES) ||
    (view.bendRadiusM !== null && view.bendRadiusM < ROTATION_BEND_RADIUS_METRES)
  );
}

/**
 * `pull` with its surge read at `view` (#3499): since when its rider has been
 * over the group's speed by {@link ROTATION_FRONT_FOLLOW_MPS}. Read in every
 * window the rider is on the front, a change still finishing behind them
 * included: a rider's turn begins in `changing`.
 */
function surgeRead(
  pull: RotationPull,
  view: RotationView,
  meanWatts: number | undefined,
): RotationPull {
  const speed = (view.members[pull.by] as MemberView).speedMps;
  const over = speed > view.groupSpeedMps + ROTATION_FRONT_FOLLOW_MPS;
  // #3498, the owner's ruling of 2026-11-30: a surge begins with a jump in
  // the rider's power over their own recent average, and a steady effort
  // over the group's speed is followed. Past the dwell it stays a surge for
  // as long as they are over the band, however their average catches up.
  // With no reading, or none yet to average, speed alone, as #3499 had it.
  const watts = readingOf(view);
  const jumped =
    watts === null ||
    meanWatts === undefined ||
    watts >= meanWatts * (1 + ROTATION_SURGE_JUMP_SHARE);
  const dwelt =
    pull.surgingSinceMs !== null && view.atMs - pull.surgingSinceMs >= ROTATION_FADE_DWELL_MS;
  const surging = over && (jumped || dwelt);
  const surgingSinceMs = surging ? (pull.surgingSinceMs ?? view.atMs) : null;
  return surgingSinceMs === pull.surgingSinceMs ? pull : { ...pull, surgingSinceMs };
}

/** The rider's power reading at `view`, watts, or `null` with none (#3498). */
function readingOf(view: RotationView): number | null {
  const watts = view.riderPowerWatts;
  return watts !== undefined && watts !== null && finite(watts) && watts >= 0 ? watts : null;
}

interface Decided {
  readonly phase: LinePhase;
  readonly order: readonly string[];
  readonly aside: string | null;
  readonly pull: RotationPull | null;
  readonly random: RaceRandom;
  readonly requests: readonly RotationRequest[];
}

/**
 * The steady line's decision: the pull runs on, or the front comes round. A
 * change needs somebody to take the front: a line whose only other member is
 * a rider sitting in does not rotate.
 */
function decideSteady(
  state: RotationState,
  view: RotationView,
  order: readonly string[],
  pull: RotationPull,
  signal: boolean,
  riderId: string | null,
): Decided {
  const front = order[0] as string;
  const hold = held(view);
  const keep = (next: RotationPull, requests: readonly RotationRequest[] = []): Decided => ({
    phase: 'steady',
    order,
    aside: null,
    pull: next,
    random: state.random,
    requests,
  });
  let comeRound: boolean;
  let running = pull;
  const requests: RotationRequest[] = [];
  if (front === riderId) {
    const speed = (view.members[front] as MemberView).speedMps;
    const under = speed < view.groupSpeedMps - ROTATION_FADE_MARGIN_MPS;
    const sinceMs = under ? (pull.fadingSinceMs ?? view.atMs) : null;
    const fromMps = under ? (pull.fadingFromMps ?? speed) : null;
    const dwelt = sinceMs !== null && view.atMs - sinceMs >= ROTATION_FADE_DWELL_MS;
    // Over a crest the group's speed steps up at once: a rider who, at the
    // rate they gained over the dwell, would be on it within the closing time
    // was closing, and a new dwell starts here (#3410). Gaining less, or not
    // at all, they were fading. Past the grace no new dwell starts (#4053), so
    // the turn is never longer than the pull, its grace and one dwell.
    const closing =
      dwelt &&
      fromMps !== null &&
      view.atMs < pull.endsAtMs + ROTATION_RIDER_GRACE_MS &&
      (speed - fromMps) * ROTATION_FADE_CLOSING_WITHIN_MS >=
        (view.groupSpeedMps - speed) * (view.atMs - sinceMs);
    const surge = surgeRead(pull, view, state.riderPowerMeanWatts);
    running = closing
      ? { ...surge, fadingSinceMs: view.atMs, fadingFromMps: speed }
      : { ...surge, fadingSinceMs: sinceMs, fadingFromMps: fromMps };
    const faded = dwelt && !closing;
    comeRound = signal || faded;
    // #3443: asked on a climb or a bend as on the level. The hold is on a
    // change the line starts, and a rider waiting to be told was otherwise
    // never told, and pulled to the crest.
    if (!comeRound) {
      if (running.asked === 0 && view.atMs >= running.endsAtMs) {
        running = { ...running, asked: 1 };
        requests.push({ kind: 'pull-off-due' });
      } else if (running.asked === 1 && view.atMs >= running.endsAtMs + ROTATION_RIDER_GRACE_MS) {
        running = { ...running, asked: 2 };
        requests.push({ kind: 'pull-off-repeat' });
      }
    }
  } else {
    comeRound = !hold && (view.atMs >= pull.endsAtMs || tired(state, view, front));
    // #3498: a member who came through is past the rider once up the road of them.
    const past = pull.comingPast;
    if (past !== undefined && distanceOf(view, front) > distanceOf(view, past)) {
      running = {
        by: pull.by,
        fromMs: pull.fromMs,
        endsAtMs: pull.endsAtMs,
        asked: pull.asked,
        fadingSinceMs: pull.fadingSinceMs,
        fadingFromMps: pull.fadingFromMps,
        surgingSinceMs: pull.surgingSinceMs,
      };
    }
  }
  const rest = seated(order.slice(1), riderId, view.riderSittingIn);
  // #3499: asked twice and still there, the next rider comes through.
  const through =
    front === riderId &&
    !comeRound &&
    !hold &&
    running.asked === 2 &&
    view.atMs >= running.endsAtMs + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS &&
    rest.length > 0;
  if (through) {
    const next = rest[0] as string;
    const started = startPull(state, view, next, state.random);
    return {
      phase: 'steady',
      order: [next, front, ...rest.slice(1)],
      aside: null,
      // #3498: it is coming past the rider, whose seat holds until it has.
      pull: { ...started.pull, comingPast: front },
      random: started.random,
      requests: [{ kind: 'coming-through' }],
    };
  }
  if (!comeRound || rest.length === 0 || (rest[0] === riderId && view.riderSittingIn)) {
    return keep(running, requests);
  }
  const started = startPull(state, view, rest[0] as string, state.random);
  return {
    phase: 'changing',
    order: rest,
    aside: front,
    pull: started.pull,
    random: started.random,
    requests: [],
  };
}

function decide(state: RotationState, view: RotationView, signal: boolean): Decided {
  const riderId = riderIdOf(state.line);
  const order = seated(state.order, riderId, view.riderSittingIn);
  const same = (phase: LinePhase, pull: RotationPull | null = state.pull): Decided => ({
    phase,
    order,
    aside: state.aside,
    pull,
    random: state.random,
    requests: [],
  });
  // The rider's pull, its surge read, while they are on the front of a change still finishing.
  const riderFront = (pull: RotationPull | null): RotationPull | null =>
    pull !== null && pull.by === riderId && order[0] === riderId
      ? surgeRead(pull, view, state.riderPowerMeanWatts)
      : pull;
  const pullFor = (): { readonly pull: RotationPull; readonly random: RaceRandom } =>
    startPull(state, view, order[0] as string, state.random);
  // #3498: a rider whose seat followed the road past the front while a change
  // finishes has the front, and their pull begins then, not when the line is
  // steady again: their turn is timed from when they took it.
  const turned = (pull: RotationPull | null): RotationPull | null =>
    pull !== null && order[0] === riderId && pull.by !== riderId
      ? startPull(state, view, riderId, state.random).pull
      : pull;
  switch (state.phase) {
    case 'forming': {
      if (!closedUp(view, order) && view.atMs - state.startedAtMs < ROTATION_FORMING_MOST_MS) {
        return same('forming', null);
      }
      const started = pullFor();
      return { ...same('steady', started.pull), random: started.random };
    }
    case 'steady': {
      // A rider who sits in while on the front hands it to the member behind,
      // who starts a pull of their own.
      if (state.pull === null || state.pull.by !== order[0]) {
        const started = pullFor();
        return { ...same('steady', started.pull), random: started.random };
      }
      return decideSteady(state, view, order, state.pull, signal, riderId);
    }
    case 'changing': {
      const aside = state.aside as string;
      const surge = riderFront(turned(state.pull));
      const last = latchWheelOf(order, view.members, riderId);
      if (distanceOf(view, aside) < distanceOf(view, last)) return same('latching', surge);
      // The rider aside who has not come back by the bound is seated last,
      // and so is one the front is not passing once it has had the time to
      // (#3593): within a few per cent of its speed, they cannot be passed
      // at its margin in the time the change has.
      const sinceMs = state.pull === null ? 0 : view.atMs - state.pull.fromMs;
      const unpassed =
        sinceMs >= ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_UNPASSED_MS &&
        (view.members[aside] as MemberView).speedMps >=
          (view.members[order[0] as string] as MemberView).speedMps *
            (1 - ROTATION_RIDER_UNPASSED_SHARE);
      if (
        aside === riderIdOf(state.line) &&
        state.pull !== null &&
        (sinceMs >= ROTATION_RIDER_CHANGE_MOST_MS || unpassed)
      ) {
        return { ...same('steady', surge), order: [...order, aside], aside: null };
      }
      return same('changing', surge);
    }
    case 'latching': {
      const aside = state.aside as string;
      const last = latchWheelOf(order, view.members, riderId);
      const band =
        aside === riderIdOf(state.line)
          ? ROTATION_RIDER_WHEEL_BAND_METRES
          : ROTATION_WHEEL_BAND_METRES;
      const pull = turned(state.pull);
      // On the wheel, and behind it (#3633): a front wheel still overlapping
      // the last wheel's is beside it, where the change left it, not on it.
      const gap = groupWheelGapM(distanceOf(view, last), distanceOf(view, aside));
      // Never for ever, for the rider: one who rides on beside the last wheel
      // is seated behind it when the change's bound is up, as in `changing`.
      const besideTooLong =
        aside === riderIdOf(state.line) &&
        state.pull !== null &&
        view.atMs - state.pull.fromMs >= ROTATION_RIDER_CHANGE_MOST_MS;
      if (gap > band || (gap < 0 && !besideTooLong)) {
        return same('latching', riderFront(pull));
      }
      // Behind the wheel it latched onto: in front of a rider up the road, else at the back.
      const seat = order.indexOf(last) + 1;
      return {
        ...same('steady', pull),
        order: [...order.slice(0, seat), aside, ...order.slice(seat)],
        aside: null,
      };
    }
    // `no-drop.ts` (#3301) moves the line into and out of these; here they hold.
    case 'waiting':
    case 'regrouping':
      return same(state.phase);
    default:
      return unknownValue(state.phase);
  }
}

/**
 * The line after one step at `view`. Inside a decision window it returns the
 * last decision unchanged, holding a pull-off press for the next window; at a
 * window it decides: see the file comment for every transition.
 *
 * @throws {GroupRideError} `view-out-of-range` for a view that is not a
 *   ride's, `instant-out-of-order` for one before the last decision, and
 *   `unknown-value` for a phase this module does not name.
 */
/**
 * Whether `watts`, the rider's power now, is a jump over their own recent
 * average ({@link ROTATION_SURGE_JUMP_SHARE}, #3498), as a surge begins with
 * one. `false` with no reading, or none yet to average. For `no-drop.ts`,
 * which reads a break from it (#3593).
 */
export function riderLifting(state: RotationState, watts: number | null): boolean {
  const mean = state.riderPowerMeanWatts;
  return (
    watts !== null &&
    mean !== undefined &&
    finite(watts) &&
    watts >= mean * (1 + ROTATION_SURGE_JUMP_SHARE)
  );
}

/** Whether the rider on their pull has been surging for the dwell (#3499). @see ROTATION_FRONT_FOLLOW_MPS */
export function riderSurging(state: RotationState, atMs: number): boolean {
  const { pull } = state;
  return (
    pull !== null &&
    pull.surgingSinceMs !== null &&
    atMs - pull.surgingSinceMs >= ROTATION_FADE_DWELL_MS
  );
}

export function stepRotation(before: RotationState, view: RotationView): RotationStep {
  checkView(before, view);
  if (view.atMs < before.nextWindowAtMs) {
    const held = view.riderSignal ? { ...before, signalPending: true } : before;
    return { state: held, roles: before.roles, demands: before.demands, requests: [] };
  }
  // #3631: the length the rider has chosen for their pull, before anything is decided on it.
  const state = retimed(before, view);
  const signal = view.riderSignal || state.signalPending;
  const decided = decide(state, view, signal);
  const riderId = riderIdOf(state.line);
  const roles = lineRoles({
    order: decided.order,
    aside: decided.aside,
    phase: decided.phase,
    riderId,
    sittingIn: view.riderSittingIn,
  });
  // A member new to the front asks for the speed the group rode in the
  // window before, so it does not lift (#3299).
  const lineSpeed =
    decided.order[0] !== state.order[0] && state.groupSpeedMps !== null
      ? state.groupSpeedMps
      : view.groupSpeedMps;
  const demands: Record<string, number> = {};
  for (const member of state.line) {
    if (member.kind !== 'bot') continue;
    const role = roles[member.id];
    demands[member.id] =
      role === 'drifting-back'
        ? lineSpeed * (1 - ROTATION_EASE_SHARE)
        : role === 'latching'
          ? lineSpeed * (1 + ROTATION_CATCH_UP_SHARE)
          : lineSpeed;
  }
  const following = state.nextWindowAtMs + ROTATION_WINDOW_MS;
  // #3498: the rider's own recent power, after this window's surge read
  // compared the reading with the average before it.
  const watts = readingOf(view);
  const was = state.riderPowerMeanWatts;
  const meanWatts =
    watts === null
      ? was
      : was === undefined
        ? watts
        : was + (watts - was) * (ROTATION_WINDOW_MS / ROTATION_SURGE_MEAN_MS);
  const next: RotationState = {
    ...state,
    ...(meanWatts === undefined ? {} : { riderPowerMeanWatts: meanWatts }),
    phase: decided.phase,
    order: decided.order,
    aside: decided.aside,
    pull: decided.pull,
    random: decided.random,
    nextWindowAtMs: following > view.atMs ? following : view.atMs + ROTATION_WINDOW_MS,
    decidedAtMs: view.atMs,
    groupSpeedMps: view.groupSpeedMps,
    // A press is spent by a steady line; one made while the rider has just
    // reached the front, before the line is steady, waits for it.
    signalPending: signal && state.phase !== 'steady' && decided.order[0] === riderId,
    roles,
    demands,
  };
  return { state: next, roles, demands, requests: decided.requests };
}
