// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How often a ride's frames are late, and what the realistic ladder does about
 * it — #4933.
 *
 * `quality.ts`' first rule reads a run of slow frames: it steps down once late
 * frames outnumber the rest for long enough. A ride can stutter for minutes
 * without that: on 2026-12-26 the test tablet drew the Central Park loop's
 * worst stretch, in leaf, at 36 frames a second with one frame in nine late,
 * and the ladder stayed on its top rung. This file counts the SHARE of late
 * frames in a window, which is what a rider feels as stutter, and it says when
 * a ride has been smooth for long enough to be given a rung back.
 *
 * ⚠️ **"Late" is the ladder's own word**, `quality.ts` §`FRAME_MS_REDUCE_ABOVE`,
 * 45 ms, and it is handed in with each frame rather than compared here. On a
 * 60 Hz display a frame is shown after 16.7, 33.3 or 50 ms, so 45 is the test
 * the issue writes as "over 33.4 ms", with room for a clock that is read a
 * millisecond or two late. A limit of 33.4 itself would count those.
 *
 * ⚠️ **The page's late frames are fewer than the screen's.** What the ladder is
 * fed is the time between animation frames, and the compositor drops some
 * frames after that. On the recorded runs the page saw 0.12 % late in the dense
 * town where the screen showed 0.6 %, and 10 % on the leaf stretch where the
 * screen showed 11 %. Every figure here is the page's, because that is what the
 * rule reads.
 *
 * ## The figures, and the runs they were chosen from
 *
 * Fourteen recorded tablet runs of 2026-12-26 on the top rung, their animation
 * frames played back through `quality.ts` §`nextWorldQuality`, from the frame
 * the loading screen went (13 s after the press on the runs from 2,000 m, which
 * were ridden second in a page already open). The most late frames any window of
 * 300 held:
 *
 * | Run | Late in the worst 300 | Late over the run |
 * |---|--:|--:|
 * | The dense town, 11 minutes | 3 | 0.12 % |
 * | The loop from 2,000 m, bare trees, four runs | 4 to 10, most inside three seconds | 0.3–0.6 % |
 * | The whole loop, bare trees, 11 minutes | 17 | 1.0 % |
 * | The loop from 3,400 m, bare trees, six runs | 18 to 24 | 2.8–3.4 % |
 * | The loop from 3,400 m, in leaf, two runs | 72 and 77 | 10 % |
 *
 * So the limit sits between 10 and 72, and {@link LATE_FRAMES_IN_WINDOW} is 15:
 * one frame in twenty, five times the town's worst window. Played back at it,
 * the town and the loop from 2,000 m never step down; the leaf stretch does
 * after 8.4 s where the ride starts in it, and 4.5 and 5.3 s after the town
 * where the ride rides into it; the bare stretch does after 21 to 49 s; and the
 * whole bare loop once it is on that stretch, at 266 s. At 18 the whole loop
 * never does. At 10 it does after 57 s, on a burst long before that stretch.
 *
 * ## Coming back, on the same runs
 *
 * A climb waits for a minute of smooth riding ({@link FIRST_CLIMB_WAIT_MS}). A
 * window that is not smooth takes its time off that minute rather than starting
 * it again, because the loop is 1.0 % late in short bursts. Asked for a minute
 * without a break, a ride that had stepped down got nothing back on the loop with
 * smooth at 1 % late, whose longest unbroken stretch is 49 s, and one rung in the
 * lap at the marks below. Played back as it is:
 *
 * | Ride | Steps down | Climbs |
 * |---|--:|--:|
 * | The town, the leaf stretch, the town | 5 | 5, to the top, about 65 s apart |
 * | The town, the leaf stretch, the whole bare loop | 5, and 2 more on the loop | 2, the first 114 s after the last step of the stretch |
 * | The leaf stretch, the four runs from 2,000 m | 5 | 4, the first 121 s after the last step |
 * | The whole bare loop alone | 4 | 1, 136 s after a step |
 * | The six bare runs from 3,400 m, one after another | 5 | none |
 * | The leaf stretch four times over | 5 | none |
 *
 * Runs are joined whole and in the order named, each from the frame its own
 * loading screen went to its last, with nothing between them. The row from
 * 2,000 m is one leaf run, either of them, and then the four in the order they
 * were ridden. No two climbs, and no step down and the climb after it, are under
 * a minute apart in any of them.
 *
 * ## A climb that does not hold, on the same loop three times over
 *
 * The bare loop is smooth for long enough to climb and then not for long enough
 * to keep it, so it is the ride that would breathe in and out. A climb is asked
 * to hold for as much SMOOTH riding as it waited for. Asked for as much time on
 * the clock instead, a climb that took 136 s to earn and was lost after 79 s
 * counted as held, and the wait never grew:
 *
 * | Steps down and climbs in each 11-minute lap | First | Second | Third |
 * |---|--:|--:|--:|
 * | Asked for time on the clock | 4 and 2 | 4 and 4 | 4 and 4 |
 * | Asked for smooth riding | 4 and 1 | 4 and 3 | 2 and 1 |
 *
 * Once a climb has held, the wait is a minute again, whether the next move is
 * down or up. So a ride that has turned smooth waits twice for what the last bad
 * stretch earned, once for a rung and once for it to hold, and not for every rung:
 * after those three laps, eleven minutes of the dense town give back all five.
 * With the grown wait asked for every rung they gave back one.
 *
 * ⚠️ **A recording does not get cheaper when the ladder steps down**, so played
 * back the later steps come as if the first had saved nothing, and the climbs as
 * if the rung below stuttered as much as the top one. How far down a real ride
 * goes, and how soon it comes back, is the tablet's to say.
 *
 * ## A ride held at 30 — #5006
 *
 * Every realistic rung draws at the display's rate, so on most rides every frame
 * is a drawn one and the frame times add up to the time ridden. A built-in route
 * held at a steady 30 skips every other refresh, so there they add up to half of
 * it. The count is of pictures all the same, and a window of 300 is ten seconds.
 * The minute a climb waits for is a minute ridden, so {@link countFrame} is
 * handed how long each picture stood beside how long its frame took. "Late" is
 * over the same 45 ms, or a picture that stood a refresh longer than it should:
 * 50 ms on a 60 Hz display, and 44 at 90 (`frame-pacer.ts` §`PacedFrame.late`).
 *
 * Pure throughout: the state is the caller's, and no clock is read.
 */

/** How many drawn frames make one block, the step the window moves by. */
export const LATE_BLOCK_FRAMES = 30;

/** How many blocks make the window. */
export const LATE_WINDOW_BLOCKS = 10;

/**
 * The window, in drawn frames: **300**, five seconds at 60 a second and eight
 * at the 38 the leaf stretch is drawn at.
 *
 * It is judged only when it is full, which is what keeps the first seconds of
 * a ride, the seconds after a step and the seconds after a return from the
 * background from being judged on a handful of frames. Of 150, 300, 450 and
 * 600, at the same share: 150 steps the whole loop down after 57 s, on a burst long
 * before its heavy stretch, and at 600 a ride that starts on the leaf stretch stutters for
 * fifteen seconds before its first step.
 */
export const LATE_WINDOW_FRAMES = LATE_BLOCK_FRAMES * LATE_WINDOW_BLOCKS;

/** How many late frames in the window step the ladder down: 15 of 300, 5 %. */
export const LATE_FRAMES_IN_WINDOW = 15;

/**
 * How many of the window's blocks must hold a late frame: 6 of 10, more than
 * half. A hitch — a program linked, a tile of a town built, a ride's first
 * second or two — is a run of late frames in a few blocks, however many frames
 * it is. Stutter is late frames all through the window: played back at any
 * figure from 1 to 6, every recorded run steps down on the same frame, and at
 * 7 the bare runs begin to come later. Entering the leaf stretch from the town
 * steps down after 4.5 and 5.3 s at 6, and 3.7 and 4.5 s at 4.
 */
export const LATE_BLOCKS_IN_WINDOW = 6;

/**
 * How much smooth riding a rung is given back for, at first: a minute, so no
 * ride steps down and up more than once a minute. It is the smooth windows'
 * time less the others', never under nought, so a burst puts a climb off for a
 * few seconds and a ride that is rough for most of each minute does not climb.
 * Taking nothing off instead gives the bare stretch from 3,400 m, rough nearly
 * all the way, a rung back that it loses inside a minute.
 */
export const FIRST_CLIMB_WAIT_MS = 60_000;

/**
 * The longest that wait grows to. A rung that is given back and lost before the
 * ride has had as much smooth riding on it as it waited for doubles the wait, so
 * a ride whose top rung stutters all the way round is not softened and sharpened
 * every minute; eight minutes still gives a long ride a rung back once the heavy
 * stretch is behind it. Both are smooth riding counted the same way: a climb is
 * never judged by the clock, which runs through the rough riding too.
 */
export const LONGEST_CLIMB_WAIT_MS = 8 * FIRST_CLIMB_WAIT_MS;

/**
 * Smooth, for a window: at most this many of its 300 frames late, a third of
 * what steps the ladder down. 1 % would be 3, the mark #4637 sets for a ride,
 * but the loop is 1 % late over all and so over that in a third of its windows.
 */
export const LATE_FRAMES_WHEN_SMOOTH = 5;

/**
 * And its mean frame at or under this. The room a climb asks for: over a 50 Hz
 * display's 20 ms, so that one can climb too, and under the 26 ms the leaf
 * stretch was drawn at, where most of the frames were already missing a
 * refresh. The runs from 2,000 m, which never step down, are drawn at 20 ms and
 * their windows either side of it: at 21 a ride that came to them on the last
 * rung gets one rung back in the five minutes, where it gets four at 22.
 */
export const MEAN_MS_WHEN_SMOOTH = 22;

/**
 * A gap longer than this is the page not being drawn — a return from the
 * background — and never a frame. The count starts again after it. The longest
 * frame in the recorded runs is 167 ms.
 */
export const SUSPENDED_GAP_MS = 1_000;

/** One block of drawn frames. */
interface FrameBlock {
  readonly late: number;
  readonly ms: number;
}

/** What is kept between frames. Absent from a ride that has fed none. */
export interface LateFrames {
  /** The window's whole blocks, oldest first, {@link LATE_WINDOW_BLOCKS} at most. */
  readonly blocks: readonly FrameBlock[];
  /** The block being filled: its frames, the late ones, and their time. */
  readonly frames: number;
  readonly late: number;
  readonly ms: number;
  /** How long the block's pictures stood: {@link ms}, but on a held ride. */
  readonly stoodMs: number;
  /** The smooth windows' time less the others', never under nought. */
  readonly smoothMs: number;
  /** How long a climb waits for. */
  readonly waitMs: number;
  /** Whether the ladder's last move was a climb. */
  readonly climbed: boolean;
  /**
   * Whether there has been as much smooth riding since that move as a climb
   * waits for. Kept once it is so: neither a rough stretch nor a return from the
   * background afterwards unmakes a climb that held.
   */
  readonly held: boolean;
}

/** A ride that has counted nothing yet. */
export const NO_LATE_FRAMES: LateFrames = {
  blocks: [],
  frames: 0,
  late: 0,
  ms: 0,
  stoodMs: 0,
  smoothMs: 0,
  waitMs: FIRST_CLIMB_WAIT_MS,
  climbed: false,
  held: false,
};

/** The count after one more drawn frame, which took `frameMs` and was shown for `stood`. */
export function countFrame(
  state: LateFrames,
  frameMs: number,
  isLate: boolean,
  stood = frameMs,
): LateFrames {
  if (frameMs > SUSPENDED_GAP_MS) {
    return { ...state, blocks: [], frames: 0, late: 0, ms: 0, stoodMs: 0, smoothMs: 0 };
  }
  const frames = state.frames + 1;
  const late = state.late + (isLate ? 1 : 0);
  const ms = state.ms + frameMs;
  const stoodMs = state.stoodMs + stood;
  if (frames < LATE_BLOCK_FRAMES) return { ...state, frames, late, ms, stoodMs };
  const blocks = [...state.blocks, { late, ms }].slice(-LATE_WINDOW_BLOCKS);
  const smoothMs = isSmooth(blocks)
    ? state.smoothMs + stoodMs
    : Math.max(0, state.smoothMs - stoodMs);
  return {
    ...state,
    blocks,
    frames: 0,
    late: 0,
    ms: 0,
    stoodMs: 0,
    smoothMs,
    held: state.held || smoothMs >= state.waitMs,
  };
}

/** Whether the window that ends on this frame is full. */
function isFull(blocks: readonly FrameBlock[]): boolean {
  return blocks.length === LATE_WINDOW_BLOCKS;
}

function lateIn(blocks: readonly FrameBlock[]): number {
  return blocks.reduce((sum, block) => sum + block.late, 0);
}

function isSmooth(blocks: readonly FrameBlock[]): boolean {
  return (
    isFull(blocks) &&
    lateIn(blocks) <= LATE_FRAMES_WHEN_SMOOTH &&
    blocks.reduce((sum, block) => sum + block.ms, 0) <= MEAN_MS_WHEN_SMOOTH * LATE_WINDOW_FRAMES
  );
}

/** Whether the ride stutters: the window is full, and too many of its frames came late, all through it. */
export function stutters({ frames, blocks }: LateFrames): boolean {
  return (
    frames === 0 &&
    isFull(blocks) &&
    lateIn(blocks) >= LATE_FRAMES_IN_WINDOW &&
    blocks.filter((block) => block.late > 0).length >= LATE_BLOCKS_IN_WINDOW
  );
}

/** Whether the ride has had as much smooth riding as a climb waits for. */
export function hasRoom(state: LateFrames): boolean {
  return state.smoothMs >= state.waitMs;
}

/** The count after a step down, by either rule: it starts again, and a climb that did not hold doubles the wait. */
export function afterStepDown(state: LateFrames): LateFrames {
  const waitMs = !state.climbed
    ? state.waitMs
    : state.held
      ? FIRST_CLIMB_WAIT_MS
      : Math.min(LONGEST_CLIMB_WAIT_MS, state.waitMs * 2);
  return { ...NO_LATE_FRAMES, waitMs };
}

/**
 * The count after a climb: it starts again, and the wait stands until the climb
 * has held. A second climb running is the first one held, because `hasRoom` asks
 * for the same smooth riding as {@link LateFrames.held}: from there the wait is
 * the first one again.
 */
export function afterClimb(state: LateFrames): LateFrames {
  const waitMs = state.climbed ? FIRST_CLIMB_WAIT_MS : state.waitMs;
  return { ...NO_LATE_FRAMES, waitMs, climbed: true };
}
