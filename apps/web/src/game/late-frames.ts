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
 * the loading screen went. The most late frames any window of 300 held:
 *
 * | Run | Late in the worst 300 | Late over the run |
 * |---|--:|--:|
 * | The dense town, 11 minutes | 3 | 0.12 % |
 * | The loop from 2,000 m, bare trees, four runs | 9 or 10, most inside three seconds | 0.5–0.7 % |
 * | The whole loop, bare trees, 11 minutes | 17 | 1.0 % |
 * | The loop from 3,400 m, bare trees, six runs | 18 to 24 | 2.8–3.7 % |
 * | The loop from 3,400 m, in leaf, two runs | 72 and 77 | 10 % |
 *
 * So the limit sits between 10 and 72, and {@link LATE_FRAMES_IN_WINDOW} is 15:
 * one frame in twenty, five times the town's worst window. Played back at it,
 * the town and the loop from 2,000 m never step down; the leaf stretch does
 * after 8.4 s where the ride starts in it, and 4.5 and 5.3 s after the town
 * where the ride rides into it; the bare stretch does after 21 to 49 s; and the
 * whole bare loop once it is on that stretch, at 266 s. At 18 the whole loop
 * never does. At 9 one run from 2,000 m does.
 *
 * ⚠️ **A recording does not get cheaper when the ladder steps down**, so played
 * back the later steps come as if the first had saved nothing. How far down a
 * real ride goes is the tablet's to say.
 *
 * Pure throughout: the state is the caller's, and no clock is read. Every
 * realistic rung draws at the display's rate, so every frame is a drawn one and
 * the frame times add up to the time ridden.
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
 * 600, at the same share: 150 takes the burst at 2,000 m, 10 late frames, over
 * the limit, and at 600 a ride that starts on the leaf stretch stutters for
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
 * How long a ride must stay smooth before it is given a rung back, at first:
 * a minute, so no ride steps down and up more than once a minute.
 */
export const FIRST_CLIMB_WAIT_MS = 60_000;

/**
 * The longest that wait grows to. A rung that is given back and does not hold
 * for as long as the ride waited for it doubles the wait, so a ride whose top
 * rung stutters all the way round is not softened and sharpened every minute;
 * eight minutes still gives a long ride its quality back once the heavy
 * stretch is behind it.
 */
export const LONGEST_CLIMB_WAIT_MS = 8 * FIRST_CLIMB_WAIT_MS;

/**
 * Smooth, for a window: at most this many of its 300 frames late — 1 %, the
 * mark #4637 sets for a ride.
 */
export const LATE_FRAMES_WHEN_SMOOTH = 3;

/**
 * And its mean frame at or under this. The room a climb asks for: over a 50 Hz
 * display's 20 ms, so that one can climb too, and under the 26 ms the leaf
 * stretch was drawn at, where most of the frames were already missing a
 * refresh.
 */
export const MEAN_MS_WHEN_SMOOTH = 21;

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
  /** How long every window has been smooth, without a break. */
  readonly smoothMs: number;
  /** How long a climb waits for. */
  readonly waitMs: number;
  /** The time since the ladder last moved, and whether that was a climb. */
  readonly sinceStepMs: number;
  readonly climbed: boolean;
}

/** A ride that has counted nothing yet. */
export const NO_LATE_FRAMES: LateFrames = {
  blocks: [],
  frames: 0,
  late: 0,
  ms: 0,
  smoothMs: 0,
  waitMs: FIRST_CLIMB_WAIT_MS,
  sinceStepMs: 0,
  climbed: false,
};

/** The count after one more drawn frame. */
export function countFrame(state: LateFrames, frameMs: number, isLate: boolean): LateFrames {
  if (frameMs > SUSPENDED_GAP_MS) {
    return { ...state, blocks: [], frames: 0, late: 0, ms: 0, smoothMs: 0 };
  }
  const frames = state.frames + 1;
  const late = state.late + (isLate ? 1 : 0);
  const ms = state.ms + frameMs;
  const sinceStepMs = state.sinceStepMs + frameMs;
  if (frames < LATE_BLOCK_FRAMES) return { ...state, frames, late, ms, sinceStepMs };
  const blocks = [...state.blocks, { late, ms }].slice(-LATE_WINDOW_BLOCKS);
  return {
    ...state,
    blocks,
    frames: 0,
    late: 0,
    ms: 0,
    sinceStepMs,
    smoothMs: isSmooth(blocks) ? state.smoothMs + ms : 0,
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

/** Whether the ride has been smooth for as long as a climb waits. */
export function hasRoom(state: LateFrames): boolean {
  return state.smoothMs >= state.waitMs;
}

/** The count after a step down, by either rule: it starts again, and a climb that did not hold doubles the wait. */
export function afterStepDown(state: LateFrames): LateFrames {
  const held = state.sinceStepMs >= state.waitMs;
  const waitMs = !state.climbed
    ? state.waitMs
    : held
      ? FIRST_CLIMB_WAIT_MS
      : Math.min(LONGEST_CLIMB_WAIT_MS, state.waitMs * 2);
  return { ...NO_LATE_FRAMES, waitMs };
}

/** The count after a climb: it starts again, and the wait stands until the climb has held. */
export function afterClimb(state: LateFrames): LateFrames {
  return { ...NO_LATE_FRAMES, waitMs: state.waitMs, climbed: true };
}
