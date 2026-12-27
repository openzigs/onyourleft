// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which animation frames are drawn under a rung's frame cap, and what the
 * quality ladder is told about them — #476.
 *
 * `quality.ts` §`QualitySettings.frameCap` was declared on every rung and read
 * by nothing, so every rung drew at the display's rate. This is what reads it.
 * `GameView`'s loop asks it once per `requestAnimationFrame` and draws only
 * when it says so.
 *
 * ## Which frames are drawn
 *
 * A cap of `c` frames a second is an interval of `1000 / c` ms, and a frame is
 * drawn when that much has passed since the last one was DUE, not since the
 * last one was drawn. The difference is the whole of 24 fps on a 60 Hz
 * display: vsyncs are 16.7 ms apart, so "41.7 ms since the last draw" is first
 * true three vsyncs later and a rider gets 20 fps; carrying the schedule
 * forward alternates two and three vsyncs and averages 24. A frame that
 * arrives very late (a stall, a backgrounded tab) restarts the schedule from
 * itself rather than drawing a burst to catch up.
 *
 * ## Even spacing, not only the right count — #4955
 *
 * A frame can only be shown on a refresh, so what a rider sees is how many
 * refreshes apart the drawn frames are. A tablet at a cap of 30 drew the right
 * number of frames and one in three of them a refresh early or late, because a
 * due time had fallen beside the limit a frame is judged by, and the clock's
 * wobble put the frame on either side of it in turn. Three things stop that:
 *
 * - **The clock is the animation frame's own timestamp**, which is even to
 *   0.1 ms. `performance.now()` read inside the callback moves by several
 *   milliseconds with whatever ran before it. The caller hands it in.
 * - **A cap that is a whole number of refreshes is counted from the last DRAWN
 *   frame** ({@link WHOLE_REFRESHES_WITHIN}): 30 on 60 Hz is every second
 *   refresh whatever the schedule was, and a display at 59.9 or 60.2 Hz never
 *   drifts to the limit. The refresh is measured, from the animation frames
 *   themselves ({@link refreshOf}).
 * - **Any other cap is judged {@link EARLY_SHARE} of a refresh before it is
 *   due**, which is away from every point 24 and 20 fall on at 60, 90 or
 *   120 Hz, so the gaps are the two whole numbers either side of the cap's.
 *
 * {@link DISPLAY_RATE}'s infinite cap is an interval of zero: every animation
 * frame is drawn, which is never faster than the display refreshes.
 *
 * ## ⚠️ What the ladder is told — a skipped frame must not read as a fast one
 *
 * The ladder (`quality.ts` §`nextQuality`) decides from a frame time. Before
 * #476 that was the gap between one animation frame and the next, and every
 * frame was drawn, so it was how long a drawn frame held the main thread and
 * the GPU. Under a cap two readings of that gap are WRONG:
 *
 * - **after a skipped frame** it is a vsync of doing nothing — 16.7 ms, a
 *   "fast frame" that would climb a hot device back up the ladder;
 * - **between two drawn frames** it is the cap itself — 50 ms at 20 fps,
 *   over `FRAME_MS_REDUCE_ABOVE`, so the floor rung would read itself as hot
 *   for ever and a 30 fps rung could never read as cool.
 *
 * So the one sample taken is **the gap that follows a DRAWN frame**: how long
 * that frame kept the next animation frame from arriving, which is the same
 * quantity the ladder was always fed on an uncapped rung, and the same
 * quantity whatever the cap. A frame after a skipped one reports nothing.
 *
 * ## A ride held below its rung — #5006
 *
 * A built-in route may be drawn at a steady 30 on a rung that asks for more
 * (`presets/presets.ts` §`STEADY_PRESETS`): `heldTo`, and the lower of the two
 * is the cap. That ride is still on a rung the ladder may take up or down, and
 * the gap after a drawn frame alone would mislead it. Where the GPU is what is
 * behind, the animation frame after a drawn one can come on time and the NEXT
 * one late: every picture stands for 50 ms, every sample reads 16.7, and a
 * ride that stutters is given a rung back. So a held ride's sample is taken
 * when the next picture is drawn, once for each: how long the picture stood
 * where the next came late, and the gap after it where it did not.
 * {@link PacedFrame.stoodMs} is the first of those whichever it was, for a wait
 * that counts time ridden.
 *
 * ⚠️ **Late is against when the picture was DUE** ({@link LATE_SHARE}), and not
 * the ladder's 45 ms. A picture one refresh late stands 50 ms on a 60 Hz
 * display but 44.4 at 90 and 41.7 at 120, and one on time can stand 50 at 40.
 * {@link PacedFrame.late} says it, because the ladder cannot read it from the
 * time. It counts towards the ladder's share of late frames, which gives up
 * detail; its run of slow frames, which can leave realism, is still 45 ms.
 *
 * One late picture is not seen: at 90 Hz and over, where nearly every frame
 * takes all its refreshes, no gap says what a refresh is. Such a ride is never
 * given a rung back, because its frames are over the mean a climb asks for.
 */

import { DISPLAY_RATE, QUALITY_LADDER } from './quality';

/**
 * How much of a refresh before it is due a frame is drawn: three eighths.
 *
 * On 60, 90 and 120 Hz the caps of 24 and 20 fall due on a refresh or a
 * quarter, a half or three quarters of the way to one. Three eighths is as far
 * from all of those as a limit can be; a half, which would draw the nearest
 * refresh, is exactly where 24 on 60 Hz falls every other frame.
 */
const EARLY_SHARE = 3 / 8;

/**
 * How near a whole number of refreshes a cap must be to be drawn as one: 2 %.
 *
 * Wide enough for a display that is not quite at the rate it names. While no
 * frame is held up it is also the most the rate drawn can differ from the cap:
 * 30.6 a second for 30. The next frame is counted from the last one DRAWN, so
 * one that is held up moves every later one back with it, and the rate can fall
 * further below the cap than this.
 */
const WHOLE_REFRESHES_WITHIN = 0.02;

/**
 * How much of a refresh over the cap's interval a held picture stands before it
 * is late: three quarters — #5006. One on time stands up to two thirds over, at
 * 40 Hz, and one a refresh late a whole one, at 60, 90 and 120.
 */
const LATE_SHARE = 3 / 4;

/** How many of the last gaps between animation frames the refresh is read from. */
const GAPS_KEPT = 32;

/**
 * The display's refresh, in ms, from the last gaps between animation frames;
 * `undefined` before there is one.
 *
 * A gap is one refresh, or more where a drawn frame held the next one off. So
 * it is read low in the sorted gaps, a quarter of the way up: under every gap a
 * heavy frame stretched, and over an odd short one.
 *
 * ⚠️ **Then averaged with the gaps near it**, because WebKit's timestamps are
 * whole milliseconds: 60 Hz is gaps of 16 and 17, and 16 alone is 4 % out,
 * past {@link WHOLE_REFRESHES_WITHIN}. Near is a quarter of a refresh, which
 * takes in the rounding and leaves out a gap of two refreshes.
 */
function refreshOf(gaps: readonly number[]): number | undefined {
  const low = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 4)];
  if (low === undefined) return undefined;
  const near = gaps.filter((gap) => Math.abs(gap - low) <= low / 4);
  return near.reduce((sum, gap) => sum + gap, 0) / near.length;
}

/**
 * How many refreshes apart a frame every `interval` ms is drawn, where that is
 * a whole number. @see WHOLE_REFRESHES_WITHIN
 */
function wholeRefreshes(interval: number, refresh: number): number | undefined {
  const refreshes = interval / refresh;
  const whole = Math.round(refreshes);
  return Math.abs(refreshes - whole) <= whole * WHOLE_REFRESHES_WITHIN ? whole : undefined;
}

/**
 * What a cap that is not a frame rate is read as: the ladder's LOWEST cap —
 * #482, from #481's review (finding 3).
 *
 * ⚠️ **It used to fail open.** `!(cap > 0)` made 0, a negative number and
 * `NaN` mean "uncapped", which is drawing at the display's rate — the heaviest
 * outcome there is, on the rungs that exist because a device is hot. A
 * mistyped rung would have drawn at full rate with every test green. So an
 * invalid cap now fails CLOSED, to the floor rung's rate.
 *
 * Clamped rather than thrown, deliberately: this runs inside
 * `requestAnimationFrame`, and a throw there ends the render loop mid-ride,
 * which is a frozen world under a rider who is pedalling. The mistake is caught
 * where it can be made instead — `quality.test.ts` §"gives every rung a cap the
 * pacer can honour" is red for any rung whose cap is neither
 * {@link DISPLAY_RATE} nor a positive number.
 *
 * ## ⚠️ What "fails closed" here rests on — #485, from #484's review
 *
 * **Two conditions, and neither is a property of this expression.**
 *
 * 1. **The ladder must hold at least one finite cap.** `Math.min()` over an
 *    empty list is `Infinity`, which *is* {@link DISPLAY_RATE} — so a ladder
 *    whose every rung drew at the display's rate would make this constant mean
 *    "uncapped" and fail OPEN again, by the same arithmetic that was meant to
 *    close it. That is not hypothetical arithmetic: the ladder's top two rungs
 *    are already `DISPLAY_RATE` (#482), and a ruling that took the remaining
 *    three there would do it. `frame-pacer.test.ts` §"#485" asserts this is a
 *    finite number, so the day the ladder stops holding one the build is red
 *    here rather than silently uncapped on a hot device.
 * 2. **The floor is the lowest cap, not a safe one.** {@link honouredCap}
 *    admits any positive finite number, so a rung mistyped as `0.001` is
 *    honoured as one frame every sixteen minutes rather than clamped. That is
 *    deliberate — this function cannot tell an unusual cap from a mistyped one,
 *    and inventing a floor here would silently override a future rung — and it
 *    is why the guard `quality.test.ts` runs over the shipped ladder is the
 *    real check rather than this one.
 */
export const INVALID_CAP_READ_AS = Math.min(
  // Over the VALID caps only, or a mistyped floor rung would make this NaN too.
  ...QUALITY_LADDER.map((rung) => rung.frameCap).filter((cap) => Number.isFinite(cap) && cap > 0),
);

/**
 * The cap the pacer actually applies: the rung's own, unless it is not a
 * frame rate. @see INVALID_CAP_READ_AS
 */
export function honouredCap(cap: number): number {
  if (cap === DISPLAY_RATE) return DISPLAY_RATE;
  return Number.isFinite(cap) && cap > 0 ? cap : INVALID_CAP_READ_AS;
}

/** What one animation frame is, to the pacer. */
export interface PacedFrame {
  /** Whether to draw on this animation frame. */
  readonly draw: boolean;
  /**
   * The sample for the quality ladder, if this animation frame produced one:
   * the gap since the previous animation frame, only when that one was drawn.
   * Where the ride is held below its rung, "A ride held below its rung" above.
   */
  readonly frameMs: number | undefined;
  /** How long the picture {@link frameMs} is about was shown, on a held ride alone — #5006. */
  readonly stoodMs?: number | undefined;
  /** Whether that picture stood past when the next was due, on a held ride alone — #5006. */
  readonly late?: boolean | undefined;
}

export class FramePacer {
  /** When the next frame is due, where the cap is not a whole number of refreshes. */
  #due: number | undefined;
  #drawnAt = 0;
  #previousAt: number | undefined;
  #previousDrawn = false;
  /** The gap that followed the last drawn frame, once there has been one. */
  #afterDrawn: number | undefined;
  #cap: number | undefined;
  /** The display's refresh, as the last frame judged against a due time read it. */
  #refresh: number | undefined;
  readonly #gaps: number[] = [];

  /**
   * Call once per animation frame with its time in milliseconds and the rung's
   * cap in frames a second.
   *
   * ⚠️ `at` is the timestamp the animation frame's callback was HANDED, not a
   * clock read inside it — #4955.
   *
   * `heldTo` is the rate this ride is held to, {@link DISPLAY_RATE} for none:
   * the lower of the two caps is drawn at — #5006.
   */
  frame(at: number, rungCap: number, heldTo: number = DISPLAY_RATE): PacedFrame {
    const gap = this.#previousAt === undefined ? undefined : Math.max(0, at - this.#previousAt);
    if (this.#previousDrawn) this.#afterDrawn = gap;
    if (gap !== undefined) {
      this.#gaps.push(gap);
      if (this.#gaps.length > GAPS_KEPT) this.#gaps.shift();
    }
    // ⚠️ Normalised BEFORE it is compared with the last one: `NaN !== NaN`, so
    // a NaN cap compared raw would read as a new cap on every frame, restart
    // the schedule every frame and draw every frame — failing open again.
    const rung = honouredCap(rungCap);
    const held = heldTo < rung;
    const cap = held ? heldTo : rung;
    const draw = this.#draws(at, cap);
    const stoodMs = held && draw && this.#afterDrawn !== undefined ? at - this.#drawnAt : undefined;
    const late = stoodMs === undefined ? undefined : this.#isLate(stoodMs, cap);
    let frameMs: number | undefined;
    if (!held) frameMs = this.#previousDrawn ? gap : undefined;
    else if (stoodMs !== undefined) frameMs = late === true ? stoodMs : this.#afterDrawn;
    this.#cap = cap;
    this.#previousAt = at;
    this.#previousDrawn = draw;
    if (draw) this.#drawnAt = at;
    return { draw, frameMs, stoodMs, late };
  }

  /**
   * Whether a picture that stood `stoodMs` was still up when the next was due.
   *
   * ⚠️ The gap after it bounds the refresh: where most frames take two
   * refreshes the refresh is read as two, and a gap of one says otherwise.
   */
  #isLate(stoodMs: number, cap: number): boolean {
    const refresh = Math.min(this.#refresh ?? Infinity, this.#afterDrawn ?? Infinity);
    return stoodMs > 1000 / cap + LATE_SHARE * refresh;
  }

  /** Whether the frame at `at` is drawn, and when the next one is due. */
  #draws(at: number, cap: number): boolean {
    const interval = cap === DISPLAY_RATE ? 0 : 1000 / cap;
    // A new cap starts its own schedule from this frame, rather than inheriting
    // a due time computed at another rate.
    if (interval === 0 || this.#due === undefined || cap !== this.#cap) {
      this.#due = at + interval;
      return true;
    }
    const refresh = refreshOf(this.#gaps) ?? 0;
    this.#refresh = refresh;
    const whole = wholeRefreshes(interval, refresh);
    const due = whole === undefined ? this.#due : this.#drawnAt + whole * refresh;
    // Never more than a share of the cap itself, so a refresh read too long
    // from a few heavy frames cannot draw above it.
    if (at < due - EARLY_SHARE * Math.min(refresh, interval)) return false;
    // Carried forward from when it was due, not from now — the 24 fps case —
    // unless that is already behind us, when the schedule restarts here.
    const next = due + interval;
    this.#due = next < at ? at + interval : next;
    return true;
  }
}
