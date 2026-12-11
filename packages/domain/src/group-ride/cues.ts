// SPDX-License-Identifier: Apache-2.0

/**
 * **The rider's cue, chosen once per decision window** — #3302, epic #3296,
 * ADR 0101 (#3297, Proposed).
 *
 * From the rotation's answer (`rotation.ts`) and what it read, pick **at most
 * one cue to show now**, by kind, so the ride teaches without nagging. A cue
 * is a kind and its family, never a sentence and never a sound: the HUD line
 * is #3305's and the sound #3306's (owner ruling 2 of 2026-11-26: a HUD line
 * plus a distinct sound per kind, no spoken voice).
 *
 * ## Events: said once, when they happen
 *
 * | Kind | When |
 * |---|---|
 * | `next-up` | on the second wheel, {@link CUE_NEXT_UP_AHEAD_MS} before the pull ahead of them ends: once a turn (#3655) |
 * | `your-pull` | the rider's role becomes `on-front` |
 * | `pull-off` | the rotation asks for it (`pull-off-due`, and its one `pull-off-repeat`) |
 * | `coming-through` | the rider overstayed, and the member on their wheel takes the front past them (#3499) |
 * | `ease` | the rider's role becomes `drifting-back`, and again every {@link CUE_EASE_REPEAT_MS} while it still is (#3500) |
 * | `last-wheel` | drifting back, the rider is within {@link CUE_LAST_WHEEL_METRES} of level with the last wheel |
 * | `back-in-line` | the rider's role goes from `latching`, or from `dropped` (#3420), to a wheel |
 * | `hold-place` | a bot that has pulled off has been beside the rider, or beside the wheel ahead of them, for {@link CUE_PLACE_GRACE_MS} (#3622); on the front, its wheels overlapping theirs (#3633). Once a pull-off |
 * | `line-up` | the front has pulled off and the rider, on a wheel, is now third in the line: one more change and they are next (#3655). Once a turn |
 * | `climb` | {@link CUE_CLIMB_AHEAD_METRES} before a climb |
 * | `regroup` | the line's `waiting` or `regrouping` begins (#3301), where it is a wait the rider is told of: never a soft wait, nor a set-off (`no-drop.ts` §`noDropWaitTold`, #3593). Said on a climb too (#3445) |
 * | `drop-warning` | a drop ride's warning begins (#3420): the rider has left the draft's reach. Once a departure |
 * | `dropped` | the rider's role becomes `dropped` (#3420) |
 * | `coaching-fades` | in `learn` with fading on, after {@link CUE_FADE_CLEAN_ROTATIONS} clean rotations (#3422) |
 *
 * Events are never held by the correction limit. Two due in one window are
 * said a window apart, in the order of the table; one whose role or phase
 * has passed by the window it would be said in is dropped, never said late
 * (#3501).
 *
 * ## When the rider's turn is coming (#3655, the owner's ride of 2026-12-03)
 *
 * *"I can see where I am but I don't know when I should be moving up."* The
 * line moves up under a rider who holds their wheel, so they are told when it
 * has, and when their turn is about to begin:
 *
 * - **`line-up`** in the window the front pulls off and the rider's seat
 *   becomes the **third** ({@link CUE_LINE_UP_SEAT}): the last change before
 *   the one that makes them next, so once a turn. Every other change that
 *   moves them up is the strip's to show and is not said: said for each, a
 *   clean rider's ride went over {@link CUE_CEILING_PER_MINUTE} (2.67 a
 *   minute against 2.5 on the fixture ride), and the owner had found the
 *   sounds busy already. **Not in a line of fewer than
 *   {@link CUE_LINE_UP_LINE_LEAST}** members: there the rider is put third as
 *   they come back from their pull, so it would be said on every turn, two
 *   pulls apart, on the smallest groups and the first ride. Not for a rider who is now next, whose cue is
 *   `next-up`; not for one who sits in, who has no turn coming; and not for
 *   a seat gained along the road with the same front, which is `move-up`'s
 *   business and the strip's.
 * - **`next-up`** {@link CUE_NEXT_UP_AHEAD_MS} before the pull ahead of the
 *   rider ends, **once for that pull** ({@link CueState.nextUpSaidFor}), so a
 *   rider whose role flickers off the second wheel and back in those ten
 *   seconds is not told twice: until #3655 it
 *   was said the moment the rider reached the second wheel, a whole pull
 *   before their turn. A rider who reaches the second wheel with less than
 *   that left of the pull ahead is told at once. Where the bot ahead pulls
 *   off early the rider is on the front before it is due, and `your-pull` is
 *   the cue.
 *
 * Both are `learn`'s, as `next-up` always was, and neither is said during a
 * hard effort. How many riders and about how long is the HUD's strip
 * (`turn-ahead.ts`), at every level.
 *
 * ## A dropped rider (#3420)
 *
 * While the rider's role is `dropped` nothing is said but `dropped` itself,
 * and `regroup` where a soft drop's line regroups for them over a crest (#3421):
 * an event that was waiting is let go, and no correction applies to a rider
 * out of the line. The re-join is `back-in-line`, in the window they are on
 * the last wheel again. The two drop kinds ({@link CUE_DROP_KINDS}) are said
 * on a climb too, where a drop ride's rider is most often left: the rider
 * needs to know.
 * ## Coaching levels (#3422, ADR 0101 D-5.7, Q17)
 *
 * {@link CUE_LEVELS}, chosen at setup and handed to {@link startCues}. A level
 * is a selection over the closed lists above and a scale on the bands, never a
 * rule of its own ({@link CUE_LEVEL_KINDS} is the table):
 *
 * - **`learn`**: every event, and corrections at the bands below. This is
 *   what the selector did before levels existed, window for window.
 * - **`remind`**: only {@link CUE_REMIND_EVENT_KINDS}, and corrections at
 *   bands {@link CUE_REMIND_BAND_SCALE} times wider: the gap, the surge, the
 *   latch and, since #3446, how far past the front a rider on a wheel is
 *   ({@link CUE_PAST_FRONT_METRES}). `shorter-pull` is a share of the rider's
 *   threshold, not a band, so it is as in `learn`. The rate limits are as in
 *   `learn`.
 * - **`quiet`**: the events of `remind`, and no correction and no mark. What
 *   is drawn for it is the HUD's (`hud/group-ride-hud.ts`).
 *
 * **The fade.** In `learn` with fading on, a **rotation** is the rider's way
 * round the line: from the ride's start, or their last `back-in-line`, to
 * their next. It is **clean** when it held the rider's own pull (`your-pull`)
 * and no correction was selected in it, said or marked: so a `close-gap` on
 * the wheel before the pull spoils it as surely as a `surging` on the front.
 * (A `shorter-pull` is said once the rider is back on a wheel, so it spoils
 * the rotation after the pull it is about.) After {@link CUE_FADE_CLEAN_ROTATIONS}
 * of them the fade is due; it is made in the first window after with no
 * event waiting and no hard effort under way, in which `coaching-fades` is
 * the cue and the level becomes `remind`. So it is said exactly once, and
 * with no power reading it waits for one, rather than fading unsaid. It is
 * never undone in the ride and never goes to `quiet`.
 *
 * Being `dropped` (#3420) spoils the rotation under way, and the re-join from
 * `dropped` is a `back-in-line` that does not end it: it ends at the rider's
 * next way back in, from `latching`, unclean.
 *
 * ## Corrections: only out of band, for a dwell
 *
 * Every distance in a band is **open road between the wheels** (#3633, the
 * owner's ruling of 2026-12-09, item 5; `spacing.ts` §`groupWheelGapM`):
 * behind a wheel, from the rider's front wheel to its back wheel; ahead of a
 * member, from the rider's back wheel to its front wheel. The numbers are the
 * ones the bands had on the odometer, now on a line at its real length. Who
 * is up the road of whom ({@link CUE_PLACE_LEVEL_METRES}) is front wheel to
 * front wheel, as a seat is.
 *
 * | Kind | Band and dwell |
 * |---|---|
 * | `close-gap` | on a wheel, more than {@link CUE_GAP_METRES} behind it for {@link CUE_GAP_DWELL_MS} |
 * | `surging` | on the front, over the group's speed by {@link CUE_SURGE_MPS} for {@link CUE_SURGE_DWELL_MS} |
 * | `past-front` | on a wheel, more than {@link CUE_PAST_FRONT_METRES} ahead of the front rider for {@link CUE_PAST_FRONT_DWELL_MS}; and aside after a pull, the change's grace (`ROTATION_RIDER_GRACE_MS`) run, more than that ahead of every bot of the line for that long (#3442) |
 * | `eased-too-much` | latching, more than {@link CUE_EASED_METRES} behind the last wheel for {@link CUE_EASED_DWELL_MS} |
 * | `shorter-pull` | after the rider's pull, back on a wheel, when that pull's mean power was over {@link CUE_SHORTER_PULL_SHARE} of the rider's own threshold |
 * | `move-up` | on a wheel and no more than {@link CUE_GAP_METRES} off the wheel ahead, a member the line has behind them up the road of them for {@link CUE_PLACE_GRACE_MS} (#3622) |
 * | `drop-back` | on a wheel, a member the line has ahead of them more than {@link CUE_PAST_FRONT_METRES} behind them on the road for {@link CUE_PLACE_GRACE_MS} (#3622); ahead of the whole line, `past-front` is weighed first |
 *
 * ## Where to be (#3622, the owner's ruling of 2026-12-01)
 *
 * *"If I am supposed to be in a different position than I am, it should
 * say."* The rider's **seat** is their place in the line's order; their
 * **place on the road** is where their odometer has them among the line's
 * members. Where the two differ for longer than the grace, the rider is told
 * where to be, once: `move-up` or `drop-back` at most once per stay in a seat
 * ({@link CueState.placeSaidSeat}), under the limits every correction has,
 * and `hold-place` once for a pull-off. In their seat, and inside the grace,
 * nothing is said. A rider ahead of the whole line is `past-front`'s, one
 * off the wheel behind is `close-gap`'s, and one who has pulled off is
 * `ease`'s and `last-wheel`'s, as before. `drop-back` is measured past the
 * wheel band, as `past-front` is since #3446 and widened with it in
 * `remind`: a rider who only overlaps the wheel ahead keeps their seat, and
 * so does one who sits in while the bot that takes the front in their place
 * comes through them. A rider on the front is told
 * neither: there the line comes past a rider who fades or has been asked to
 * pull off, and the rotation brings them round. Which seat it is, is on the HUD's
 * strip and not in the sentence: no cue carries a number.
 *
 * At most one correction every {@link CUE_CORRECTION_GAP_MS}. The same one is
 * said at most twice in a row; after that it comes back as a quiet **mark**
 * for the role strip, counted for the debrief, and is not said. A band still
 * broken when the limit opens again is due at once.
 *
 * **A run ends after {@link CUE_RUN_QUIET_MS} with no correction** said or
 * marked (#3446): "in a row" is corrections that follow one another, and a
 * band broken again that long after the last is a new run, said again. A band
 * that stays broken is marked each time the limit opens, so its run goes on.
 *
 * **Past the front is past the wheel band** (#3446), as no-drop measures off
 * the front (`no-drop.ts` §1: one who only overlaps the front keeps their
 * seat). A rider who sits in is passed over: the rotation gives the front to
 * the bot on their wheel (`rotation.ts` §`seated`), which is up to that band
 * behind them until it has come through. Measured with no band, every pull
 * change past a rider who sat in was a `past-front`.
 *
 * ## Silence
 *
 * - **No power reading, no cue at all**, and no mark: silence is the answer
 *   to "I do not know" (`apps/web/src/game/audio-cues.ts`, the epic's safety
 *   rule 11).
 * - **Nothing during a hard effort beyond the cue that started it.** The hard
 *   effort is a climb, from its `climb` cue to its crest: no correction and no
 *   event but {@link CUE_TIME_CRITICAL} and a drop ride's
 *   {@link CUE_DROP_KINDS}. Those are the two the line's safety needs,
 *   `pull-off` and `last-wheel`, and `regroup` (#3445, ADR 0101's amendment
 *   of 2026-12-10). (The rotation starts no pull change there, but it still
 *   asks the rider on the front to pull off when their pull's time is up,
 *   #3443: so `pull-off` comes from that ask, and `last-wheel` from the
 *   rider's press.) `regroup` is said because a climb is where a rider is
 *   most often dropped, and a wait that began there and went on to
 *   `regrouping` over the top is one hold, so it is never said again at the
 *   crest: until #3445 such a rider heard nothing for the whole wait.
 *   **Every other event the climb holds back is dropped, not deferred**: it
 *   is not queued for the crest, where it would be said late, about a moment
 *   past (#3501's rule). A role it names that is still so at the crest is
 *   said then only if it happens again there.
 * - **No kind urges more effort** ({@link CUE_ASK}), and no cue carries a
 *   power, or any number, for the rider to reach.
 *
 * ## `shorter-pull` and the rider's threshold
 *
 * The issue left open how the rider's own recent average or threshold reaches
 * the game during a ride. It does: `apps/web/src/game/own-threshold.ts` reads
 * the threshold power the rider set into `GamePort.ownThresholdPower` (#2077),
 * `undefined` when they set none. This module takes it as
 * {@link CueView.thresholdWatts} and computes the pull's mean from the power
 * it is handed each window. **With no threshold, `shorter-pull` is never
 * said**: nothing here guesses one (`analysis/thresholds.ts`' default is not
 * for the HUD either).
 *
 * Deterministic and platform-free: time is the rotation view's `atMs`, there is no
 * clock and no draw, and only `+ − × ÷`, `min` and `max` (ADR 0067 D-5.2).
 * Every number is *proposed*: a feel parameter for the harness (#3309) and the
 * owner's ride.
 */

import { GroupRideError } from './errors';
import { unknownValue, type LinePhase, type RiderRole } from './roles';
import {
  ROTATION_RIDER_GRACE_MS,
  ROTATION_WHEEL_BAND_METRES,
  ROTATION_WINDOW_MS,
  type MemberView,
  type RotationStep,
  type RotationView,
} from './rotation';
import { GROUP_BIKE_LENGTH_METRES, groupWheelGapM } from './spacing';

/** The events, in the order a rotation meets them. */
export const CUE_EVENT_KINDS = [
  'next-up',
  'your-pull',
  'pull-off',
  'coming-through',
  'ease',
  'last-wheel',
  'back-in-line',
  'hold-place',
  'line-up',
  'climb',
  'regroup',
  'drop-warning',
  'dropped',
  'coaching-fades',
] as const;

/** One of {@link CUE_EVENT_KINDS}. */
export type CueEventKind = (typeof CUE_EVENT_KINDS)[number];

/** The corrections, in the order they are weighed when two are due at once. */
export const CUE_CORRECTION_KINDS = [
  'past-front',
  'surging',
  'eased-too-much',
  'close-gap',
  'move-up',
  'drop-back',
  'shorter-pull',
] as const;

/** One of {@link CUE_CORRECTION_KINDS}. */
export type CueCorrectionKind = (typeof CUE_CORRECTION_KINDS)[number];

/** The two corrections that say where to be (#3622): at most one of them for a seat. */
export const CUE_PLACE_KINDS: readonly CueCorrectionKind[] = ['move-up', 'drop-back'];

/** Every cue kind. */
export type CueKind = CueEventKind | CueCorrectionKind;

/** Every cue kind, events first. */
export const CUE_KINDS: readonly CueKind[] = [...CUE_EVENT_KINDS, ...CUE_CORRECTION_KINDS];

/**
 * What a cue asks of the rider, which is never more effort:
 * - `hold`: keep riding as you are, at the group's speed;
 * - `ease`: ride a little easier;
 * - `position`: move in the line, smoothly;
 * - `inform`: nothing to do yet.
 */
export const CUE_ASKS = ['hold', 'ease', 'position', 'inform'] as const;

/** One of {@link CUE_ASKS}. */
export type CueAsk = (typeof CUE_ASKS)[number];

/** What each kind asks. A kind that asked for more effort would need an ask this list does not have. */
export const CUE_ASK: Readonly<Record<CueKind, CueAsk>> = {
  'next-up': 'inform',
  'your-pull': 'hold',
  'pull-off': 'position',
  'coming-through': 'position',
  ease: 'ease',
  'last-wheel': 'position',
  'back-in-line': 'ease',
  'hold-place': 'hold',
  'line-up': 'inform',
  climb: 'inform',
  regroup: 'inform',
  'drop-warning': 'position',
  dropped: 'inform',
  'coaching-fades': 'inform',
  'close-gap': 'position',
  surging: 'ease',
  'past-front': 'ease',
  'eased-too-much': 'position',
  'move-up': 'position',
  'drop-back': 'ease',
  'shorter-pull': 'inform',
};

/** The cue to show now: its kind and whether it is an event or a correction. Nothing else. */
export type Cue =
  | { readonly family: 'event'; readonly kind: CueEventKind }
  | { readonly family: 'correction'; readonly kind: CueCorrectionKind };

/**
 * The events said even during a hard effort: the two the line's safety needs,
 * and since #3445 (the owner's ruling of 2026-11-30) `regroup`, so a rider
 * dropped on a climb, where they are most likely to be, is told the group is
 * waiting for them.
 */
export const CUE_TIME_CRITICAL: readonly CueEventKind[] = ['pull-off', 'last-wheel', 'regroup'];

/**
 * The events only a drop ride selects (#3420): said even during a hard
 * effort, since a climb is where a rider is dropped. A no-drop ride never
 * selects them.
 */
export const CUE_DROP_KINDS: readonly CueEventKind[] = ['drop-warning', 'dropped'];

/** The coaching levels, a closed list (#3422, ADR 0101 D-5.7, Q17). @see the module note */
export const CUE_LEVELS = ['learn', 'remind', 'quiet'] as const;

/** One of {@link CUE_LEVELS}. */
export type CueLevel = (typeof CUE_LEVELS)[number];

/**
 * The events `remind` and `quiet` keep, *proposed*: {@link CUE_TIME_CRITICAL},
 * the line easing for the rider among them (#3445), the rider's pull, and
 * the next rider coming through (#3499); and a drop ride's {@link CUE_DROP_KINDS}, which every
 * level says (#3420).
 */
export const CUE_REMIND_EVENT_KINDS: readonly CueEventKind[] = [
  ...CUE_TIME_CRITICAL,
  // #3499: a bot coming past the rider is said at every level, as the ask it follows is.
  'coming-through',
  'your-pull',
  // A drop ride's two kinds are said at every level (#3420): the rider needs to know.
  ...CUE_DROP_KINDS,
];

/** `remind`'s correction bands are this many times `learn`'s, *proposed*: **1.5**. */
export const CUE_REMIND_BAND_SCALE = 1.5;

/** `learn` fades to `remind` after this many clean rotations, *proposed*: **3**. */
export const CUE_FADE_CLEAN_ROTATIONS = 3;

/**
 * Every kind a selector started at each level can select, in
 * {@link CUE_KINDS} order. `coaching-fades` is `learn`'s alone, and only with
 * fading on: it is the cue of the window that leaves `learn`.
 */
export const CUE_LEVEL_KINDS: Readonly<Record<CueLevel, readonly CueKind[]>> = {
  learn: CUE_KINDS,
  remind: CUE_KINDS.filter(
    (kind) =>
      (CUE_REMIND_EVENT_KINDS as readonly CueKind[]).includes(kind) ||
      (CUE_CORRECTION_KINDS as readonly CueKind[]).includes(kind),
  ),
  quiet: CUE_KINDS.filter((kind) => (CUE_REMIND_EVENT_KINDS as readonly CueKind[]).includes(kind)),
};

/** Whether a selector at `level` says the event `kind` when it happens. */
function levelSays(level: CueLevel, kind: CueEventKind): boolean {
  switch (level) {
    case 'learn':
      return true;
    case 'remind':
    case 'quiet':
      return CUE_REMIND_EVENT_KINDS.includes(kind);
    default:
      return unknownValue(level);
  }
}

/**
 * How often `ease` is said again while the rider is still drifting back, ms:
 * **15 s** (#3500, "at most every few seconds"; 6 s until #3633). A rider who
 * eases by the line's 12 % at 30 km/h comes back 1 m a second, and the line
 * of six at its real length, 2.4 m a rider, is 12 m long: they are behind it
 * in about 12 s and hear it once, as they did in the 3 s the line took when
 * it was drawn 0.65 m a rider. One who keeps the front's power hears it until
 * the line has come past them.
 */
export const CUE_EASE_REPEAT_MS = 15_000;

/**
 * `next-up` is said this long before the pull ahead of the rider ends, ms:
 * **10 s** (#3655, "about 10 s before the rider's turn"). A feel parameter for
 * the owner's ride.
 */
export const CUE_NEXT_UP_AHEAD_MS = 10_000;

/**
 * Drifting back, the rider's back wheel this close to the last wheel's front
 * wheel, metres of open road (#3633): `last-wheel`. **1.8**, about a bike
 * length to come back across in.
 */
export const CUE_LAST_WHEEL_METRES = 1.8;

/** `climb` is said this far before a climb, metres: the rotation's hold, **300**. */
export const CUE_CLIMB_AHEAD_METRES = 300;

/** `close-gap`: more than this behind the wheel, metres: **2**. */
export const CUE_GAP_METRES = 2;

/** `close-gap`: for this long, ms: **4 s**. */
export const CUE_GAP_DWELL_MS = 4_000;

/** `surging`: over the group's speed by this, m/s: **2 km/h**. */
export const CUE_SURGE_MPS = 2 / 3.6;

/** `surging`: for this long, ms: **5 s**. */
export const CUE_SURGE_DWELL_MS = 5_000;

/**
 * `past-front`: more than this ahead of the front, metres of open road from
 * the rider's back wheel to its front wheel (#3633): the bots' wheel band,
 * **1 m**. It was odometer metres, the overlap no-drop let a rider keep their
 * seat with on a line a wheel gap a rider long.
 */
export const CUE_PAST_FRONT_METRES = ROTATION_WHEEL_BAND_METRES;

/** `past-front`: ahead of the front for this long, ms: **3 s**. */
export const CUE_PAST_FRONT_DWELL_MS = 3_000;

/** `eased-too-much`: more than this behind the last wheel while latching, metres: **5**. */
export const CUE_EASED_METRES = 5;

/** `eased-too-much`: for this long, ms: **2 s**. */
export const CUE_EASED_DWELL_MS = 2_000;

/**
 * How long the rider's place on the road must differ from their seat before
 * they are told where to be, ms: **3 s** (#3622, proposed in the issue). The
 * dwell of `move-up`, `drop-back` and `hold-place`.
 */
export const CUE_PLACE_GRACE_MS = 3_000;

/**
 * Two members this near along the road are level, and neither is ahead of
 * the other, metres: **0.05**, the draft's own level gap and what the rider's
 * seat follows the road by (`no-drop.ts` §`NO_DROP_PASS_METRES`).
 */
export const CUE_PLACE_LEVEL_METRES = 0.05;

/** `shorter-pull`: a pull whose mean power was over this share of the rider's threshold: **105 %**. */
export const CUE_SHORTER_PULL_SHARE = 1.05;

/** At most one correction this often, ms: **20 s**. Events are exempt. */
export const CUE_CORRECTION_GAP_MS = 20_000;

/** The same correction is said at most this many times in a row; after, it is a mark. */
export const CUE_SAME_CORRECTION_MOST = 2;

/**
 * A run of the same correction ends after this long with no correction said
 * or marked, ms: **2 min**, six times {@link CUE_CORRECTION_GAP_MS}. A feel
 * parameter for the harness (#3309) and the owner's ride (#3446).
 */
export const CUE_RUN_QUIET_MS = 120_000;

/**
 * The most cues a minute a clean rider hears over the fixture ride, asserted
 * by `cues.test.ts` so a change that makes the ride nag goes red: **2.5**.
 */
export const CUE_CEILING_PER_MINUTE = 2.5;

/**
 * The seat, front nought, at which `line-up` is said (#3655): **2**, third in
 * the line, one change before the rider is next. One seat and not every
 * seat, so the cue is once a turn and the ride stays under
 * {@link CUE_CEILING_PER_MINUTE}.
 */
export const CUE_LINE_UP_SEAT = 2;

/**
 * The fewest members a line has for `line-up` to be said in it (#3655, the
 * review of PR 3673): **6**, five bots and the rider. In a smaller line the
 * change that makes the rider third is one or two pulls after their own, so
 * the cue would be said every turn with little between: measured on the
 * ceiling test's road with three bots, 2.93 cues a minute with it against
 * 2.5 without. The first ride's line is three bots.
 */
export const CUE_LINE_UP_LINE_LEAST = 6;

/** What the selector reads, once per decision window. */
export interface CueView {
  /** The rotation's answer for this instant. */
  readonly rotation: RotationStep;
  /** What the rotation read; its `atMs` is the time. */
  readonly line: RotationView;
  /** The rider's power now, watts, or `null` with no reading. */
  readonly powerWatts: number | null;
  /** The rider's own threshold power, watts, or `null` where they set none (`GamePort.ownThresholdPower`). */
  readonly thresholdWatts: number | null;
  /**
   * When a drop ride's warning ends, ms, while one runs (`step.ts`
   * §`GroupRideTick.warningEndsAtMs`, #3420); absent or `null`, none.
   */
  readonly warningEndsAtMs?: number | null;
  /**
   * Whether the line's hold is one the rider is told of (`no-drop.ts`
   * §`noDropWaitTold`, #3593): `false` through a soft wait and a set-off,
   * which say nothing. Absent, every `waiting` and `regrouping` is.
   */
  readonly waitTold?: boolean;
}

/** An event waiting for its window. */
export interface PendingCue {
  readonly kind: CueEventKind;
  readonly atMs: number;
}

/** The selector's whole state: plain data. */
export interface CueState {
  readonly nextWindowAtMs: number;
  /** The instant of the last decision, or `null` before the first. */
  readonly decidedAtMs: number | null;
  /** The rider's role and the line's phase at the last window, `null` before it. */
  readonly role: RiderRole | null;
  readonly phase: LinePhase | null;
  /** Whether the line was held, in a way the rider is told of, at the last window (#3593). */
  readonly waitTold: boolean;
  /** Events detected and not yet said. */
  readonly pending: readonly PendingCue[];
  /** Since when each correction's band has been broken, or `null`. */
  readonly outSinceMs: Readonly<Record<CueCorrectionKind, number | null>>;
  /** When the last correction was said or marked. */
  readonly correctionAtMs: number | null;
  /** The last correction said or marked, and how many times in a row: a run ends after {@link CUE_RUN_QUIET_MS}. */
  readonly run: { readonly kind: CueCorrectionKind; readonly times: number } | null;
  /** Quiet marks, by kind, for the debrief (#3310). */
  readonly marks: Readonly<Record<CueCorrectionKind, number>>;
  /** Whether the line is inside the 300 m before a climb, or on it. */
  readonly climbing: boolean;
  /**
   * The seat, front nought, the rider was last told where to be for (#3622),
   * or `null` once they have another: `move-up` and `drop-back` are selected
   * at most once per stay in a seat: back in a seat they have left, they may be
   * told again.
   */
  readonly placeSaidSeat: number | null;
  /**
   * When the pull `next-up` was last said for began (`RotationPull.fromMs`),
   * or `null` before any (#3655): once for a pull, whatever the rider's role
   * does in its last ten seconds.
   */
  readonly nextUpSaidFor: number | null;
  /** The front member and the rider's seat, front nought, at the last window; `null` before it, and the seat for a rider out of the order (#3655). */
  readonly front: string | null;
  readonly seat: number | null;
  /** Since when a bot that has pulled off has been beside the rider or the wheel ahead of them, or `null` (#3622). */
  readonly besideSinceMs: number | null;
  /** The bot `hold-place` was said for, until nobody is aside (#3622): once a pull-off. */
  readonly holdSaidFor: string | null;
  /** Whether `last-wheel` has been said in this drift back. */
  readonly lastWheelSaid: boolean;
  /**
   * When `ease` was last said or queued in this drift back, or `null` before
   * it is and once the rider is no longer drifting back (#3500).
   */
  readonly easeAtMs: number | null;
  /** The rider's power on the front this pull: a sum and a count of windows. */
  readonly pullWatts: { readonly sum: number; readonly windows: number };
  /** Whether a `shorter-pull` waits for the rider to be back on a wheel. */
  readonly shorterPullDue: boolean;
  /** The end of the drop warning running at the last window, or `null` (#3420). */
  readonly warningEndsAtMs: number | null;
  /** The coaching level now: the one chosen, or `remind` once `learn` has faded (#3422). */
  readonly level: CueLevel;
  /** Whether `learn` fades. */
  readonly fade: boolean;
  /** The rider's clean rotations so far. */
  readonly cleanRotations: number;
  /** Whether no correction has been selected in the rider's rotation under way. */
  readonly rotationClean: boolean;
  /** Whether the rider's rotation under way has held their own pull. */
  readonly rotationPulled: boolean;
  /** Whether the fade waits for a window to be said and made in. */
  readonly fadeDue: boolean;
  /** When `learn` faded to `remind`, the view's ms, or `null` while it has not. */
  readonly fadedAtMs: number | null;
}

/** What {@link startCues} is told of the rider's coaching (#3422). */
export interface CueCoaching {
  /** The level chosen; `learn` unless named. */
  readonly level?: CueLevel;
  /** Whether `learn` fades to `remind`; off unless named, as before levels existed. */
  readonly fade?: boolean;
}

/** One window's answer. */
export interface CueStep {
  readonly state: CueState;
  /** The cue to show now, or `null`. */
  readonly cue: Cue | null;
  /** A correction returned as a quiet mark instead of a cue, or `null`. */
  readonly mark: CueCorrectionKind | null;
}

const noneOut: Readonly<Record<CueCorrectionKind, number | null>> = {
  'past-front': null,
  surging: null,
  'eased-too-much': null,
  'close-gap': null,
  'move-up': null,
  'drop-back': null,
  'shorter-pull': null,
};

const noMarks: Readonly<Record<CueCorrectionKind, number>> = {
  'past-front': 0,
  surging: 0,
  'eased-too-much': 0,
  'close-gap': 0,
  'move-up': 0,
  'drop-back': 0,
  'shorter-pull': 0,
};

/**
 * The selector before the ride's first window, at the coaching chosen.
 *
 * @throws {GroupRideError} `view-out-of-range` for a start that is not finite;
 *   `unknown-value` for a level that is not one of {@link CUE_LEVELS}.
 */
export function startCues(atMs: number, coaching: CueCoaching = {}): CueState {
  if (!Number.isFinite(atMs)) {
    throw new GroupRideError(
      'view-out-of-range',
      'a cue start must be a finite number of milliseconds',
    );
  }
  const level = coaching.level ?? 'learn';
  if (!CUE_LEVELS.includes(level)) {
    throw new GroupRideError('unknown-value', 'a coaching level must be one this module names');
  }
  return {
    level,
    fade: coaching.fade === true,
    cleanRotations: 0,
    rotationClean: true,
    rotationPulled: false,
    fadeDue: false,
    fadedAtMs: null,
    nextWindowAtMs: atMs,
    decidedAtMs: null,
    role: null,
    phase: null,
    waitTold: false,
    pending: [],
    outSinceMs: noneOut,
    correctionAtMs: null,
    run: null,
    marks: noMarks,
    climbing: false,
    placeSaidSeat: null,
    nextUpSaidFor: null,
    front: null,
    seat: null,
    besideSinceMs: null,
    holdSaidFor: null,
    lastWheelSaid: false,
    easeAtMs: null,
    pullWatts: { sum: 0, windows: 0 },
    shorterPullDue: false,
    warningEndsAtMs: null,
  };
}

/** Whether a role is on a wheel in the line: where `close-gap` and `past-front` apply. */
function onWheel(role: RiderRole): boolean {
  switch (role) {
    case 'second-wheel':
    case 'in-line':
    case 'last-wheel':
    case 'sitting-in':
      return true;
    case 'on-front':
    case 'drifting-back':
    case 'latching':
    case 'gapped':
    case 'off-the-back':
    case 'off-the-front':
    case 'dropped':
      return false;
    default:
      return unknownValue(role);
  }
}

/** Whether a phase is the group easing or waiting for the rider (#3301). */
function regrouping(phase: LinePhase): boolean {
  switch (phase) {
    case 'waiting':
    case 'regrouping':
      return true;
    case 'forming':
    case 'steady':
    case 'changing':
    case 'latching':
      return false;
    default:
      return unknownValue(phase);
  }
}

function member(view: RotationView, id: string): MemberView {
  return view.members[id] as MemberView;
}

/**
 * Whether a queued event still says what is so (#3501): its role or phase is
 * still the rider's, so it is said a window late and true, or dropped.
 * `climb`, the fade and a drop warning name no role, and stay.
 */
function stillSo(
  kind: CueEventKind,
  role: RiderRole,
  waitTold: boolean,
  pulledOff: boolean,
): boolean {
  switch (kind) {
    case 'next-up':
      return role === 'second-wheel';
    // #3499's hand-over says drop in behind the rider coming through: so while
    // the rider is on the seat behind them, and past once they are anywhere else.
    case 'coming-through':
      return role === 'second-wheel';
    case 'your-pull':
    case 'pull-off':
      return role === 'on-front';
    case 'ease':
      return role === 'drifting-back';
    case 'last-wheel':
      // Slotting in behind the last wheel is still what a rider latching on does.
      return role === 'drifting-back' || role === 'latching';
    case 'back-in-line':
      return onWheel(role);
    // #3622: for as long as a bot is aside and the rider is in a seat to hold.
    case 'hold-place':
      return pulledOff && (role === 'on-front' || onWheel(role));
    // #3655: while they are on a wheel with a turn coming and are not yet next. (A queued
    // one is said a window on, and the line does not change twice in two windows.)
    case 'line-up':
      return role === 'in-line' || role === 'last-wheel';
    case 'regroup':
      return waitTold;
    // A drop ride's `dropped` (#3420) is past once the rider is back on a wheel.
    case 'dropped':
      return role === 'dropped';
    // Its warning stays: a dropped rider is already told nothing else (`stepCues`).
    case 'drop-warning':
    case 'climb':
    case 'coaching-fades':
      return true;
    default:
      return unknownValue(kind);
  }
}

/** The events that happened in this window, in {@link CUE_EVENT_KINDS} order. */
function eventsNow(
  state: CueState,
  view: CueView,
  rider: string,
  role: RiderRole,
  climbing: boolean,
  waitTold: boolean,
  holdDue: boolean,
): CueEventKind[] {
  const { rotation, line } = view;
  const was = state.role;
  const order = rotation.state.order;
  const last = order[order.length - 1] as string;
  const levelM = groupWheelGapM(member(line, rider).distanceM, member(line, last).distanceM);
  const through = rotation.requests.some((each) => each.kind === 'coming-through');
  const warning = view.warningEndsAtMs ?? null;
  const front = order[0] as string;
  const seat = order.indexOf(rider);
  const { pull } = rotation.state;
  const happened: Record<CueEventKind, boolean> = {
    // Not as the next rider comes through them: that cue says where they go (#3499).
    // #3655: once a turn, about ten seconds before the pull ahead of them ends.
    'next-up':
      role === 'second-wheel' &&
      !through &&
      pull !== null &&
      pull.by === front &&
      state.nextUpSaidFor !== pull.fromMs &&
      line.atMs >= pull.endsAtMs - CUE_NEXT_UP_AHEAD_MS,
    'your-pull': role === 'on-front' && was !== 'on-front',
    'pull-off': rotation.requests.some(
      (each) => each.kind === 'pull-off-due' || each.kind === 'pull-off-repeat',
    ),
    'coming-through': through,
    // #3500: and again while the rider is still aside, until they are back in the line.
    ease:
      role === 'drifting-back' &&
      (was !== 'drifting-back' ||
        state.easeAtMs === null ||
        line.atMs - state.easeAtMs >= CUE_EASE_REPEAT_MS),
    'last-wheel':
      role === 'drifting-back' && !state.lastWheelSaid && levelM <= CUE_LAST_WHEEL_METRES,
    'back-in-line': (was === 'latching' || was === 'dropped') && onWheel(role),
    'hold-place': holdDue,
    // #3655: the front has pulled off and the line has moved up under the rider.
    'line-up':
      (role === 'in-line' || role === 'last-wheel') &&
      state.front !== null &&
      state.front !== front &&
      state.seat !== null &&
      seat < state.seat &&
      seat === CUE_LINE_UP_SEAT &&
      rotation.state.line.length >= CUE_LINE_UP_LINE_LEAST,
    climb: climbing && !state.climbing,
    // Once a wait the rider is told of: a soft wait that becomes a real one says it then.
    regroup: waitTold && !state.waitTold,
    // A new countdown is a new departure: once each.
    'drop-warning': warning !== null && warning !== state.warningEndsAtMs,
    dropped: role === 'dropped' && was !== 'dropped',
    // Never read off the line: the fade's own window says it (`stepCues`).
    'coaching-fades': false,
  };
  return CUE_EVENT_KINDS.filter((kind) => happened[kind]);
}

/** Which corrections' bands are broken now, at `scale` times the stated bands. */
function outOfBand(
  view: CueView,
  rider: string,
  role: RiderRole,
  shorterPullDue: boolean,
  scale: number,
): Record<CueCorrectionKind, boolean> {
  const { rotation, line } = view;
  const order = rotation.state.order;
  const at = order.indexOf(rider);
  const me = member(line, rider);
  const ahead = at > 0 ? member(line, order[at - 1] as string) : null;
  const front = member(line, order[0] as string);
  const last = member(line, order[order.length - 1] as string);
  // #3622: on a wheel, and where the road has the rider against the members either side of it.
  const seated = at > 0 && onWheel(role);
  const upTheRoad = (id: string): boolean =>
    member(line, id).distanceM > me.distanceM + CUE_PLACE_LEVEL_METRES;
  // Past the wheel band, as `past-front` is (#3446): a rider who only overlaps the wheel
  // ahead keeps their seat, and a bot coming through one who sits in is that near behind.
  const downTheRoad = (id: string): boolean =>
    groupWheelGapM(me.distanceM, member(line, id).distanceM) > CUE_PAST_FRONT_METRES * scale;
  // #3442: aside after their pull, the change's grace run, and up the road of
  // every bot of the line, which is still meant to come past them. Not off the
  // front, which is a real break (ADR 0101, the amendment of 2026-12-01): their
  // role stays `drifting-back` (up the road of the last wheel, never `latching`),
  // and only this correction says where they are. A rider in a seat is one of
  // `order`, never up the road of themself, so only one out of it can be: aside,
  // or `dropped`, whom no-drop puts back on the last wheel before they are past it.
  const { pull } = rotation.state;
  const aheadAside =
    pull !== null &&
    line.atMs - pull.fromMs >= ROTATION_RIDER_GRACE_MS &&
    order.every(
      (id) =>
        groupWheelGapM(me.distanceM, member(line, id).distanceM) > CUE_PAST_FRONT_METRES * scale,
    );
  return {
    // `off-the-front` is that same fact as no-drop (#3301) names it.
    'past-front':
      role === 'off-the-front' ||
      aheadAside ||
      (onWheel(role) &&
        groupWheelGapM(me.distanceM, front.distanceM) > CUE_PAST_FRONT_METRES * scale),
    surging: role === 'on-front' && me.speedMps > line.groupSpeedMps + CUE_SURGE_MPS * scale,
    'eased-too-much':
      role === 'latching' &&
      groupWheelGapM(last.distanceM, me.distanceM) > CUE_EASED_METRES * scale,
    'close-gap':
      onWheel(role) &&
      ahead !== null &&
      groupWheelGapM(ahead.distanceM, me.distanceM) > CUE_GAP_METRES * scale,
    // Off their own wheel, moving up is closing the gap, which is `close-gap`'s to say. And
    // never on the front: a rider there with the line coming past them is fading, or has been
    // asked to pull off, and the rotation brings them round; "move up" would say the opposite.
    'move-up':
      seated &&
      ahead !== null &&
      groupWheelGapM(ahead.distanceM, me.distanceM) <= CUE_GAP_METRES &&
      order.slice(at + 1).some(upTheRoad),
    // Ahead of the whole line this is so too, and `past-front` is weighed before it.
    'drop-back': seated && order.slice(0, at).some(downTheRoad),
    'shorter-pull': shorterPullDue && onWheel(role),
  };
}

/** How long each correction's band must be broken before it is due, ms. */
const DWELL_MS: Readonly<Record<CueCorrectionKind, number>> = {
  'past-front': CUE_PAST_FRONT_DWELL_MS,
  surging: CUE_SURGE_DWELL_MS,
  'eased-too-much': CUE_EASED_DWELL_MS,
  'close-gap': CUE_GAP_DWELL_MS,
  'move-up': CUE_PLACE_GRACE_MS,
  'drop-back': CUE_PLACE_GRACE_MS,
  'shorter-pull': 0,
};

function checkView(state: CueState, view: CueView): void {
  if (state.decidedAtMs !== null && view.line.atMs < state.decidedAtMs) {
    throw new GroupRideError(
      'instant-out-of-order',
      'a cue view time must not be before the last decision',
    );
  }
  for (const watts of [view.powerWatts, view.thresholdWatts]) {
    if (watts !== null && !(Number.isFinite(watts) && watts >= 0)) {
      throw new GroupRideError(
        'view-out-of-range',
        'a power and a threshold must be finite watts of at least zero, or null',
      );
    }
  }
}

/**
 * The cue to show at `view`, if any, and the selector after it. Inside a
 * decision window it says nothing and changes nothing; a line with no rider
 * says nothing at all.
 *
 * @throws {GroupRideError} `view-out-of-range` for a power or threshold that
 *   is not finite watts;
 *   `instant-out-of-order` for a window before the last.
 */
export function stepCues(state: CueState, view: CueView): CueStep {
  checkView(state, view);
  const silent = { cue: null, mark: null } as const;
  if (view.line.atMs < state.nextWindowAtMs) return { state, ...silent };
  const following = state.nextWindowAtMs + ROTATION_WINDOW_MS;
  const nextWindowAtMs =
    following > view.line.atMs ? following : view.line.atMs + ROTATION_WINDOW_MS;
  const rider = view.rotation.state.line.find((each) => each.kind === 'rider')?.id;
  if (rider === undefined) return { state: { ...state, nextWindowAtMs }, ...silent };
  const role = view.rotation.roles[rider] as RiderRole;
  const phase = view.rotation.state.phase;
  // #3593: a soft wait and a set-off are silent.
  const waitTold = regrouping(phase) && view.waitTold !== false;
  const climbAheadM = view.line.climbAheadM;
  const climbing = climbAheadM !== null && climbAheadM <= CUE_CLIMB_AHEAD_METRES;

  // The rider's pull: its mean power, and whether a shorter one is to be suggested after it.
  const onFront = role === 'on-front';
  const pullWatts = onFront
    ? {
        sum:
          state.role === 'on-front'
            ? state.pullWatts.sum + (view.powerWatts ?? 0)
            : (view.powerWatts ?? 0),
        windows:
          (state.role === 'on-front' ? state.pullWatts.windows : 0) +
          (view.powerWatts === null ? 0 : 1),
      }
    : state.pullWatts;
  let shorterPullDue = state.shorterPullDue;
  if (state.role === 'on-front' && !onFront) {
    const { sum, windows } = state.pullWatts;
    shorterPullDue =
      view.thresholdWatts !== null &&
      windows > 0 &&
      sum / windows > CUE_SHORTER_PULL_SHARE * view.thresholdWatts;
  }

  // #3622: a bot that has pulled off, beside the rider or the wheel ahead of
  // them: up the road of the rider, and no further up it than that wheel. On
  // the front there is no wheel ahead, and it is beside them while its wheels
  // overlap theirs, a bike length up the road at most (#3633): further, the
  // new front is still behind its wheel, where a line at its real length
  // hands it the front 2.4 m back, and a clean rider is told nothing.
  const { order, aside } = view.rotation.state;
  const seat = order.indexOf(rider);
  const pulledOff = aside !== null && aside !== rider;
  const beside =
    pulledOff &&
    seat >= 0 &&
    (onFront || onWheel(role)) &&
    member(view.line, aside).distanceM >
      member(view.line, rider).distanceM + CUE_PLACE_LEVEL_METRES &&
    member(view.line, aside).distanceM <=
      (seat === 0
        ? member(view.line, rider).distanceM + GROUP_BIKE_LENGTH_METRES
        : member(view.line, order[seat - 1] as string).distanceM + CUE_PLACE_LEVEL_METRES);
  const besideSinceMs = beside ? (state.besideSinceMs ?? view.line.atMs) : null;
  const holdDue =
    besideSinceMs !== null &&
    view.line.atMs - besideSinceMs >= CUE_PLACE_GRACE_MS &&
    state.holdSaidFor !== aside;

  const hard = climbing && state.climbing;
  const detected = eventsNow(state, view, rider, role, climbing, waitTold, holdDue);
  const fresh = [
    // #3501: a queued event whose moment has passed is dropped, not said late.
    ...state.pending.filter((each) => stillSo(each.kind, role, waitTold, pulledOff)),
    ...detected.map((kind) => ({ kind, atMs: view.line.atMs })),
  ].filter(
    (each) =>
      // Only what the level says (#3422); the drop kinds it always says (#3420).
      levelSays(state.level, each.kind) &&
      // A dropped rider hears that they are dropped, and nothing else (#3420)
      // but that the line regroups for them, on a soft drop (#3421).
      (role !== 'dropped' || each.kind === 'dropped' || each.kind === 'regroup') &&
      // Nothing during a hard effort beyond the cue that started it, the
      // time-critical events (`regroup` among them since #3445) and a drop
      // ride's two. The rest are dropped here, not deferred to the crest.
      (!hard ||
        CUE_TIME_CRITICAL.includes(each.kind) ||
        CUE_DROP_KINDS.includes(each.kind) ||
        each.kind === 'climb'),
  );

  // #3422: the rider's rotations, back in the line to back in the line, toward the fade.
  let { rotationClean, rotationPulled, cleanRotations } = state;
  if (detected.includes('your-pull')) rotationPulled = true;
  // #3420: being dropped spoils the rotation, and the re-join from `dropped`
  // does not end it: the rotation runs on to the rider's next way back in.
  if (role === 'dropped') rotationClean = false;
  if (detected.includes('back-in-line') && state.role !== 'dropped') {
    if (rotationPulled && rotationClean) cleanRotations += 1;
    rotationClean = true;
    rotationPulled = false;
  }
  const fadeDue =
    state.fadeDue ||
    (state.level === 'learn' && state.fade && cleanRotations >= CUE_FADE_CLEAN_ROTATIONS);

  const scale = state.level === 'remind' ? CUE_REMIND_BAND_SCALE : 1;
  const broken = outOfBand(view, rider, role, shorterPullDue, scale);
  const outSinceMs: Record<CueCorrectionKind, number | null> = { ...noneOut };
  for (const kind of CUE_CORRECTION_KINDS) {
    outSinceMs[kind] =
      broken[kind] && !climbing ? (state.outSinceMs[kind] ?? view.line.atMs) : null;
  }

  const base: CueState = {
    ...state,
    nextWindowAtMs,
    decidedAtMs: view.line.atMs,
    role,
    phase,
    waitTold,
    climbing,
    // #3622: another seat is another place to be told of.
    placeSaidSeat: state.placeSaidSeat === seat ? seat : null,
    // #3655: said or queued with a reading, once for the pull it announces the end of.
    nextUpSaidFor:
      view.powerWatts !== null && detected.includes('next-up')
        ? (view.rotation.state.pull?.fromMs ?? state.nextUpSaidFor)
        : state.nextUpSaidFor,
    front: order[0] ?? null,
    seat: seat < 0 ? null : seat,
    besideSinceMs,
    // Said or queued with a reading, as `last-wheel` is; kept until nobody is aside.
    holdSaidFor: !pulledOff
      ? null
      : view.powerWatts !== null && detected.includes('hold-place')
        ? aside
        : state.holdSaidFor,
    // A detected last-wheel is said or queued: either way it is not detected again this drift.
    // With no power reading it is neither (the window drops it), so it stays to be detected.
    lastWheelSaid:
      role === 'drifting-back'
        ? state.lastWheelSaid || (view.powerWatts !== null && detected.includes('last-wheel'))
        : false,
    // Said or queued with a reading; without one, it stays due for the next window that has one.
    easeAtMs:
      role === 'drifting-back'
        ? view.powerWatts !== null && detected.includes('ease')
          ? view.line.atMs
          : state.easeAtMs
        : null,
    pullWatts,
    shorterPullDue,
    outSinceMs,
    warningEndsAtMs: view.warningEndsAtMs ?? null,
    rotationClean,
    rotationPulled,
    cleanRotations,
    fadeDue,
  };

  // No power reading: no cue at all, and nothing waits to be said when it
  // returns. A due fade is not said, and so not made: it waits for a reading.
  if (view.powerWatts === null) return { state: { ...base, pending: [] }, ...silent };

  const [first, ...rest] = fresh;
  if (first !== undefined) {
    return {
      state: { ...base, pending: rest },
      cue: { family: 'event', kind: first.kind },
      mark: null,
    };
  }

  // #3422: the fade, said once and made in the same window, after any event
  // and never during a hard effort.
  if (fadeDue && !hard) {
    return {
      state: { ...base, pending: [], level: 'remind', fadeDue: false, fadedAtMs: view.line.atMs },
      cue: { family: 'event', kind: 'coaching-fades' },
      mark: null,
    };
  }

  // Quiet selects no correction, said or marked.
  if (state.level === 'quiet') return { state: { ...base, pending: [] }, ...silent };

  const limitOpen =
    state.correctionAtMs === null || view.line.atMs - state.correctionAtMs >= CUE_CORRECTION_GAP_MS;
  const due = CUE_CORRECTION_KINDS.find((kind) => {
    const since = outSinceMs[kind];
    return (
      since !== null &&
      view.line.atMs - since >= DWELL_MS[kind] &&
      // #3622: where to be is said at most once per stay in a seat.
      !(CUE_PLACE_KINDS.includes(kind) && state.placeSaidSeat === seat)
    );
  });
  if (!limitOpen || due === undefined) return { state: { ...base, pending: [] }, ...silent };

  // The same correction as the last, and not after a quiet time: the run goes on.
  const { run, correctionAtMs } = state;
  const runOn =
    run !== null &&
    run.kind === due &&
    correctionAtMs !== null &&
    view.line.atMs - correctionAtMs < CUE_RUN_QUIET_MS;
  const times = runOn ? run.times + 1 : 1;
  const quiet = times > CUE_SAME_CORRECTION_MOST;
  const after: CueState = {
    ...base,
    pending: [],
    correctionAtMs: view.line.atMs,
    run: { kind: due, times },
    marks: quiet ? { ...state.marks, [due]: state.marks[due] + 1 } : state.marks,
    shorterPullDue: due === 'shorter-pull' ? false : shorterPullDue,
    placeSaidSeat: CUE_PLACE_KINDS.includes(due) ? seat : base.placeSaidSeat,
    // A correction selected, said or marked, inside the rider's rotation spoils it.
    rotationClean: false,
  };
  return quiet
    ? { state: after, cue: null, mark: due }
    : { state: after, cue: { family: 'correction', kind: due }, mark: null };
}
