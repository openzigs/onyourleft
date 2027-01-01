// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The gradient control loop — where #90's driver meets a real trainer (#362).
 *
 * `packages/domain`'s `createSimulationDriver` decides **what gradient to ask
 * for and when**, and writes nothing; `packages/sensors/protocol`'s
 * `createSimulationWriter` writes and decides nothing. This file is the third
 * piece, and it is in `apps/web` for the reason `workout/session.ts` is: the
 * driver lives in a package that may not name a GATT characteristic, the writer
 * lives in one that may not name a route, and neither may import the other's
 * concern. Joining them is a product decision and this is where product
 * decisions go.
 *
 * ⚠️ **It is the whole of #362, and the defect was that nobody had written
 * it.** Both halves shipped in #90, both were unit-tested, both were green, and
 * `grep -rn createSimulationWriter apps/` returned nothing. The gate that
 * should have said so could not: docs/agents/wiring-gate.md §4j's watched set is the client's
 * own seams, and these two live in `packages/`. #363 is that gate.
 *
 * ## What a sample does
 *
 * One call, at most one write offered, **never awaited**. The driver's own rate
 * limit (once a second), deadband (0.1 %), clamp (±25 %) and walk (2 % a
 * second) decide whether there is anything to say at all, so this file adds no
 * policy of its own about what may be written — which is deliberate: bounding
 * a setpoint is `packages/domain`'s job precisely so that one implementation
 * binds every caller, and a second opinion here would be a second source of
 * truth for how steep a hill a rider may be given. ⚠️ What this file does add
 * (2026-12-15) is that it **applies** that one implementation, the domain's
 * `limitGradeChange`, to every write it makes and not only the driver's: the
 * corrections and the ease past the end all leave through
 * one function, `send`, so no path here reaches the trainer unwalked.
 *
 * ## Three things this owns that neither package can
 *
 * **One: a failed write makes the trainer's held parameters a guess, so the
 * driver is restarted.** Without that the driver still believes it wrote the
 * gradient it was refused, its deadband suppresses the identical value on the
 * next sample, and the trainer is left holding the hill from *before* the
 * failure for as long as the road stays similar. `SimulationDriver.restart`
 * exists for exactly this and says so; this is its production caller.
 *
 * **Two: ending a ride releases the trainer — and ⚠️ ON THE TRAINER MEASURED,
 * NOTHING THIS CLIENT CAN SEND REMOVES THE RESISTANCE.** This paragraph has
 * been wrong twice, and a reviewer who remembers either earlier version is
 * reading an old file: first it said `stop()` was "the deliberate way to end
 * resistance"; then PR #442 made the release an FTMS Reset because FTMS says a
 * Reset returns the machine to its defaults.
 *
 * The hazard is real: FTMS simulation parameters persist on the machine until
 * they are changed, so a rider who ends a ride on a 9 % wall and walks away
 * leaves the flywheel loaded against whoever gets on next. What the machine
 * does about it was measured ([#372](https://github.com/openzigs/onyourleft/issues/372)):
 *
 * - **Stop, 2026-09-19.** End a ride on a steep climb and turn the cranks by
 *   hand, then again on a steep descent: **climb heavy, descent easy**, so the
 *   grade was still applied after an acknowledged `0x08`. (A single hand-turn
 *   cannot show this — a direct-drive trainer always has drag, and simulation
 *   resistance nearly vanishes at zero speed — which is why validation 0002 L5
 *   now uses the pedal-through test and reads the trainer's own power.)
 * - **Reset, 2026-09-21**, PR #442's build, ERG: acknowledged `80 01 01`, and
 *   the trainer held 198–202 W across 64–81 rpm, then raised power as cadence
 *   fell. It cleared nothing a Stop did not, and it revoked control, so every
 *   ride ended with the rider asking for control again.
 *
 * The owner accepted the retention on 2026-09-21, on the condition that the app
 * can take control again — which it can — and reversed that on 2026-12-15: a
 * ride must not end with its last grade on the machine. So
 * {@link GradientSession.stop} calls `control.letGo()`, which is the ride
 * controller's ONE release: after a gradient it writes a flat road and then
 * sends a Stop, so what a retaining machine keeps is the flat road, not the
 * climb. After a descent, where flat is the heavier road, it first walks up to
 * it, at most 2 % a second (`ride/controller.ts` §`beginRelease`). The value of it being one method is that the next time hardware says
 * what a release should send, it changes in one place.
 *
 * ⚠️ If the machine refuses or does not answer the Stop, the rider is told the
 * trainer may still be holding resistance — by the ride controller, on the Ride
 * screen and on this game's route picker. An acknowledged Stop says nothing of
 * the kind, because on the measured trainer it would be saying it every time.
 *
 * **Three: a rider is told when a write is refused.** A caller offering a
 * gradient every second has nowhere to catch a rejection that arrives four
 * seconds later, so the writer reports to a callback and this turns it into a
 * sentence. `control-not-permitted` is the one a rider can act on.
 *
 * ## What is deliberately NOT sent
 *
 * `SimulationParameters` carries a wind speed, a rolling resistance coefficient
 * and a wind resistance coefficient as well as the grade. **Only the grade is
 * written**, and the protocol client's documented defaults stand for the rest.
 *
 * - **Wind** is out of #362's scope by that issue's own words. The rider's
 *   chosen wind is a vector on `SimulationSetup` (#326, #335) and sending it
 *   would change what the resistance *means* — the trainer would add a headwind
 *   the game's own physics has already charged the rider for, twice.
 * - **The drag area** the rider picks in #365 is likewise not forwarded. FTMS's
 *   wind resistance coefficient is `0.5 · ρ · c_d·A` in kg/m, so the protocol
 *   client's 0.51 default is a `c_d·A` of about 0.83 m² — larger than any
 *   position `rider.ts` offers. Making the two agree is a real improvement and
 *   a real change to what a rider feels, which is its own issue rather than a
 *   rider-visible side effect of wiring the gradient up.
 *
 * ## Past a route's end, flat — #3345
 *
 * Past a point-to-point route's end the road is drawn on level
 * (`past-the-finish.ts`, #3336), and the owner's ruling of 2026-11-26 is that
 * the trainer eases to 0 % to match. `distanceOnRoute` clamps there, so the
 * driver alone would hold the route's last grade for as long as the rider
 * rode on. So past the end the grade written walks toward a target that falls
 * from the route's last grade to 0 % over {@link PAST_THE_END_EASE_METRES} of
 * riding, and then holds 0 %.
 *
 * ⚠️ **Bounded the way every grade change this file did not choose is
 * bounded** (`CORRECTION_GRADE_STEP_PERCENT_PER_SECOND`, 1 % a second, at most
 * one write a second): a rider fast enough to cover the 100 m before the walk
 * does is eased over a little more road, never stepped. And it only ever moves
 * toward flat: a write past the end is never further from 0 % than the one
 * before it, so the ramp is monotonic whatever the trainer was last asked for.
 * Exactly where the drawing draws on and nowhere else: not on a loop, and not
 * on an open-world view, which has a road of its own ahead.
 *
 * ## While the rider's own *Pause* holds the ride, eased to flat — #5056
 *
 * FTMS parameters persist, so until #5056 a rider who pressed *Pause* on a
 * climb rested against the climb. {@link GradientSession.easeForPause} walks
 * the grade in force to 0 % (ADR 0126), one step a write by the domain's
 * `limitGradeChange`, and writes **nothing** where that grade is already flat
 * or a descent: 0 % there would be the heavier of the two. Control is kept.
 * The first sample after the pause walks back up from the grade the trainer
 * holds, as the start of a ride walks up from flat, so *Resume* never puts the
 * hill back in one step.
 */

import {
  createSimulationDriver,
  distanceOnRoute,
  GRADE_BEFORE_ANY_WRITE_PERCENT,
  gradeAt,
  gradePercent,
  limitGradeChange,
  MAX_SIMULATED_GRADE_PERCENT,
  metres,
  SIMULATION_GRADE_DEADBAND_PERCENT,
  SIMULATION_SETPOINT_INTERVAL_SECONDS,
  unixSeconds,
  type GradePercent,
  type HeldGrade,
  type RouteProfile,
  type Seconds,
  type SimulationDriver,
} from '@onyourleft/domain';
import {
  controlRefusalOf,
  createSimulationWriter,
  type ControlRefusal,
  type SimulationSink,
  type SimulationWriter,
} from '@onyourleft/sensors/protocol';
import { isSensorError } from '@onyourleft/sensors';

import type { GradientTrainer } from './trainer-port';
import { TargetHeldBack } from '../ride/held-back';
import { CORRECTION_GRADE_STEP_PERCENT_PER_SECOND } from '../net/correction';
import { sceneryAnchor } from './scenery-anchor';

/**
 * How far past a point-to-point route's end the trainer is eased to 0 % over
 * — #3345: **100 m** of riding, the owner's "about 100 m". Where it and the
 * rate bound (`CORRECTION_GRADE_STEP_PERCENT_PER_SECOND`) disagree, the bound
 * wins.
 */
export const PAST_THE_END_EASE_METRES = 100;

export interface GradientSessionOptions {
  /** The route being ridden. The driver reads its grade at the rider's distance. */
  readonly profile: RouteProfile;
  readonly control: GradientTrainer;
  /** Told after anything that changes {@link GradientSessionState}. */
  readonly onChange?: ((state: GradientSessionState) => void) | undefined;
  /**
   * The grade the first write is walked from — #2899, ADR 0087 D-6.4, which
   * names the start of a ride among the changes sent through the bounded
   * path. With it the first write is at most one step
   * (`CORRECTION_GRADE_STEP_PERCENT_PER_SECOND`) from this grade, and the
   * writes after it walk to the road's own at that rate; without it the
   * first write is the driver's, walked from flat at the driver's own rate
   * (`MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND`) — since 2026-12-15, a
   * route the rider chose included. `GameView` hands 0 % for an open-world road whose heights
   * come from tiles the rider did not choose.
   */
  readonly walkFrom?: GradePercent | undefined;
}

/** What the screen may say about the road the trainer is simulating. */
export interface GradientSessionState {
  /**
   * The gradient the trainer was last **asked** for, or `undefined` before the
   * first write.
   *
   * ⚠️ Asked for, not confirmed. `setSimulationParameters` resolves on the
   * machine's indication, so a value here with no {@link fault} beside it did
   * land — but the two move at different instants and a screen that read this
   * as "holding" would be one write ahead of the trainer for about a second.
   */
  readonly asked: GradePercent | undefined;
  /**
   * The gradient the trainer last **confirmed**, or `undefined` before the
   * first answer. Not {@link asked}, which moves when a write is made and moves
   * back if it is refused: this is the one that says a write has landed (#5083).
   */
  readonly confirmed: GradePercent | undefined;
  /** How many writes were attempted. The number that was zero for the whole of #362. */
  readonly writes: number;
  /**
   * How many offers were superseded before they reached the wire.
   *
   * A diagnostic rather than a fault: a machine slower than the driver coalesces
   * setpoints and that is the writer working correctly. It is here for the
   * reason `WorkoutSessionState.cadenceRetained` is there — it is the only
   * place the coalescing is observable at all, and a bound nothing can see is a
   * guard nobody is keeping. ⚠️ **Since 2026-12-15 it stays 0**: nothing is
   * offered while a write is unanswered (`sample`), so nothing waits to be
   * coalesced, and a non-zero count would mean a write went out walked from a
   * grade that was not on the wire.
   */
  readonly coalesced: number;
  /** The last write that could not be made, in words a rider can act on. */
  readonly fault: string | undefined;
}

export interface GradientSession {
  state(): GradientSessionState;
  /**
   * Offer where the rider has got to. Returns immediately; never rejects.
   *
   * @param at the ride's own elapsed clock. ⚠️ **Monotonic ride seconds rather
   * than a wall clock**, and the conversion to the driver's `UnixSeconds` is the
   * one line below that does it. The driver compares instants only by
   * *difference* — its rate limit and its "not after the last write" guard are
   * both subtractions — so any monotonic basis in seconds is correct, and this
   * one is strictly better than `Date.now()`: it is derived from the
   * simulation's origin (`simulation.ts` §`GameState.elapsed`), so it cannot
   * step backwards over a clock correction and strand the driver refusing every
   * later sample.
   * @param distance the rider's own odometer in metres, **not** wrapped onto
   * the route. `distanceOnRoute` does the wrap inside the driver, so a second
   * lap re-rides the same hills.
   * @param bounded that the rider is being moved toward a room's position
   * (#782, `net/correction.ts`), so the gradient written may change by at most
   * `CORRECTION_GRADE_STEP_PERCENT_PER_SECOND` a second. ⚠️ A write that falls
   * short of the road is OWED: the next samples keep walking toward the road
   * at the same rate after the correction ends, and only when the trainer is
   * on the road's own grade does the driver take over again — so a bounded
   * write never leaves the trainer holding a grade the road does not have.
   */
  sample(at: Seconds, distance: number, bounded?: boolean): void;
  /**
   * Read the grade from `profile` from the next sample on, at the ride
   * distance `sample` is given minus `origin` — #2982, an open-world ride's
   * rolling route (`open-world/road.ts`).
   *
   * ⚠️ **ADR 0087 D-6, the grade's safety, is the reason this is a method
   * here and not a new session.** A choice made before the lock, an extension
   * and the trim change no grade the rider can have been sent (D-6.2, D-6.3),
   * so the driver goes on as it was: its rate limit and deadband are not
   * reset, and nothing is written for the change itself. A U-turn changes the
   * road under the rider at once (D-6.4): with `turned`, the grade written
   * walks to the new road at `CORRECTION_GRADE_STEP_PERCENT_PER_SECOND`, 1 %
   * a second, by the path a room's correction already walks (`sample`'s
   * `bounded`). And so does any other change that moves the grade where the
   * rider last was by the deadband or more: the walk is for every change the
   * lock could not prevent, not only the ones a caller named.
   */
  follow(profile: RouteProfile, origin: number, turned: boolean): void;
  /**
   * The rider's own *Pause* is holding the ride: ease the trainer one step
   * toward a flat road — #5056, and the module note's last section. Called
   * again and again while the pause lasts, because the walk is bounded and a
   * refused write is made again, as a ride makes it. Returns immediately;
   * never rejects.
   *
   * Nothing while a write is unanswered, nothing inside one write interval of
   * the last, and nothing at all when the grade in force is not a climb or no
   * grade was ever confirmed or sent: what the trainer holds then is not known
   * to be heavier than flat. There is no call that ends it: the next
   * {@link sample} is the ride going on.
   *
   * @param at the seconds {@link sample} is given, carried on through the
   * pause by the caller. ⚠️ The ride's own clock may come back BEHIND it — a
   * race held on its line does not count a pause — and a last write in its
   * future is then taken as made at the first sample, so the road is never
   * kept from the trainer for as long as the pause was.
   */
  easeForPause(at: Seconds): void;
  /**
   * End the ride and let the trainer go — `control.letGo()`, an FTMS Stop
   * (#372). @see the module note, "Two", for what that does not do.
   *
   * Idempotent: `GameView` tears down from the "End ride" button and from the
   * effect's cleanup, and a rider who navigates away has ended the ride just as
   * surely as one who pressed the button — validation 0002 L7 checks the second.
   */
  stop(): void;
  /** Resolves once no write is outstanding. For a test, and for a clean teardown. */
  settled(): Promise<void>;
}

export function createGradientSession(options: GradientSessionOptions): GradientSession {
  const { control, onChange } = options;

  /**
   * The road the grade is read from, and the ride distance of its distance
   * zero: the ride's profile at 0, or the last {@link GradientSession.follow}.
   */
  let road: { readonly profile: RouteProfile; readonly origin: number } = {
    profile: options.profile,
    origin: 0,
  };
  /**
   * #2982: the driver reads the road it is handed at each sample, so it is
   * handed one that is always the road followed. A new driver for a new road
   * would forget its last write, and write again at once, inside its own rate
   * limit, for a change that by ADR 0087 D-6.2 changes nothing it sent.
   */
  const followed = new Proxy({} as RouteProfile, {
    get: (_target, key) => Reflect.get(road.profile, key) as unknown,
  });
  /**
   * The descent the trainer may still hold from before this ride
   * ({@link GradientTrainer.startsFrom}), read until a write is made; it takes
   * the place of `walkFrom` and of flat. The rate is still the road's own.
   */
  let heldBefore: number | undefined;
  const firstFrom = (): number => heldBefore ?? options.walkFrom ?? GRADE_BEFORE_ANY_WRITE_PERCENT;
  /** The ride distance of the last sample, where {@link GradientSession.follow} compares the roads. */
  let lastDistance: number | undefined;
  const roadGrade = (on: { readonly profile: RouteProfile; readonly origin: number }): number => {
    const distance = lastDistance ?? 0;
    const raw = gradeAt(on.profile, distanceOnRoute(on.profile, metres(distance - on.origin)));
    return Number.isFinite(raw)
      ? Math.max(-MAX_SIMULATED_GRADE_PERCENT, Math.min(MAX_SIMULATED_GRADE_PERCENT, raw))
      : 0;
  };

  const driver: SimulationDriver = createSimulationDriver({
    profile: followed,
    walkFrom: options.walkFrom,
  });
  let fault: string | undefined;
  let stopped = false;
  /** The grade last handed to the writer, and the ride second it was. */
  let sent: { readonly grade: number; readonly at: number } | undefined;
  /** A bounded write left the trainer short of the road. @see GradientSession.sample */
  let owed = false;
  /**
   * The grade the trainer last CONFIRMED (#932), apart from {@link sent}, which
   * is only what it was last asked for. After a refused or unanswered write it
   * is the one grade this client knows the machine is on, so a correction
   * walks on from here rather than from nothing.
   */
  let acknowledged: number | undefined;
  /** {@link GradientSession.easeForPause} has written, and no sample has walked on from it yet. */
  let easedForPause = false;

  // Writes are one at a time (the writer keeps one in flight), so the last to
  // resolve is the newest the trainer holds.
  const sink: SimulationSink = {
    setSimulationParameters: async (parameters) => {
      await control.setSimulationParameters(parameters);
      acknowledged = parameters.grade;
    },
  };

  /** What the driver is told the trainer holds: the grade, and when if a clock read it. */
  const held = (grade: number, at: number): HeldGrade =>
    Number.isFinite(at)
      ? { grade: gradePercent(grade), at: unixSeconds(at) }
      : { grade: gradePercent(grade) };

  /**
   * **The one place a grade leaves this session for the trainer**
   * (2026-12-15). Every write — the driver's, a correction's walk, the ease
   * past a route's end — is handed here, and here it is
   * walked from the grade last handed to the writer by the domain's
   * `limitGradeChange`: at most `MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND`
   * from it, and never past `MAX_SIMULATED_GRADE_PERCENT`. With nothing handed
   * yet it walks from the descent the trainer may still hold, `walkFrom`, or
   * flat. `sample` offers nothing while a
   * write is unanswered, so the grade last handed to the writer is the grade
   * on the wire, and after a refusal it is put back to the one last confirmed.
   *
   * The paths above it already walk, so on today's tree it cuts nothing; it is
   * here so that a path that forgets to walk is walked anyway. ⚠️ **A cut
   * write is owed, never dropped**: what it fell short by is walked on the
   * next samples by `sample`'s bounded path, so a cut never leaves the trainer
   * holding a grade the road does not have — the driver would otherwise hold
   * its deadband against a grade it believes it wrote. Returns what was written.
   */
  const send = (wanted: number, at: number): number => {
    const from = sent ?? {
      grade: firstFrom(),
      at: Number.NEGATIVE_INFINITY,
    };
    const grade = limitGradeChange(from.grade, wanted, at - from.at);
    if (grade !== wanted) owed = true;
    sent = { grade, at };
    writer.offer({ grade: gradePercent(grade) });
    return grade;
  };

  const writer: SimulationWriter = createSimulationWriter(sink, {
    onError: (error: unknown, parameters) => {
      fault = faultText(error, parameters.grade);
      // ⚠️ **The half that is easy to leave out, and the one that matters.**
      // The driver believes it wrote the gradient it was refused, so its
      // deadband would suppress the identical value for as long as the road
      // stays similar — leaving the trainer on the hill from before the
      // failure, with this code thinking it had already corrected it. That is
      // `SimulationDriver.restart`'s stated purpose, word for word. It walks
      // on from the grade last confirmed, or with none from where the first
      // write walked from: never from the refused grade, which the trainer
      // may not hold.
      driver.restart(
        held(
          acknowledged ?? firstFrom(),
          acknowledged === undefined
            ? Number.NEGATIVE_INFINITY
            : (sent?.at ?? Number.NEGATIVE_INFINITY),
        ),
      );
      // #782: and the bounded path's own memory of what was written, for the
      // same reason — the next write is a fresh one.
      //
      // ⚠️ #932: but NOT its bound. Until #932 this cleared `sent` and `owed`
      // outright, so the write after a fault went through the driver and put
      // the road's own grade on the trainer at once — up to the whole ±8 %
      // swing a room correction (#782) is bounded to walk. The trainer is on
      // the grade it last confirmed, so the walk goes on from THAT, at the
      // same rate, whether or not a correction was owed when the fault came.
      if (acknowledged === undefined || stopped) {
        // Nothing confirmed: nothing known to walk from, as before #932.
        sent = undefined;
        owed = false;
      } else {
        const at = sent?.at ?? Number.NEGATIVE_INFINITY;
        sent = { grade: acknowledged, at };
        // Nothing waits behind the refused write to be walked from it: since
        // 2026-12-15 nothing is offered while a write is on the wire
        // (`sample`), so the next write is walked from the grade confirmed.
      }
      changed();
    },
  });

  const snapshot = (): GradientSessionState => ({
    // ⚠️ What was last handed to the writer — the driver's setpoint, or since
    // #782 a bounded one. Until #782 this read `driver.last()`, which is right
    // only while the driver is the one writer: a bounded write restarts it, and
    // it would have reported nothing asked while the trainer was being walked
    // up a hill. Both writers set it, and a refused write clears it with the
    // driver's own `restart`, so the two cannot disagree about a fault.
    asked: sent === undefined ? undefined : gradePercent(sent.grade),
    confirmed: acknowledged === undefined ? undefined : gradePercent(acknowledged),
    writes: writer.attempted(),
    coalesced: writer.coalesced(),
    fault,
  });

  const changed = (): void => {
    onChange?.(snapshot());
  };

  /**
   * How far past the end of the road followed `distance` is, where the drawing
   * draws on past it (`past-the-finish.ts` §`drawnPastTheFinish`'s own test):
   * `undefined` short of the end, on a loop and on an open-world view.
   */
  const pastTheEnd = (distance: number): number | undefined => {
    const { profile, origin } = road;
    if (profile.loop || sceneryAnchor(profile) !== undefined) return undefined;
    const past = distance - origin - profile.totalDistance;
    return past > 0 ? past : undefined;
  };

  /** #3345: one sample `past` metres past the end. @see the module note. */
  const easeToFlat = (at: number, past: number): void => {
    // The route's last grade, as the driver clamps it, falling to 0 % over the ease.
    const target = roadGrade(road) * Math.max(0, 1 - past / PAST_THE_END_EASE_METRES);
    const first = sent === undefined;
    const last =
      sent ??
      (options.walkFrom === undefined
        ? undefined
        : { grade: firstFrom(), at: Number.NEGATIVE_INFINITY });
    let grade = target;
    if (last !== undefined) {
      if (!(at - last.at >= SIMULATION_SETPOINT_INTERVAL_SECONDS)) return;
      const step =
        CORRECTION_GRADE_STEP_PERCENT_PER_SECOND *
        Math.min(at - last.at, SIMULATION_SETPOINT_INTERVAL_SECONDS);
      const toward = Math.max(last.grade - step, Math.min(last.grade + step, target));
      // Only ever toward flat: never further from 0 % than the last write.
      // (`+ 0`: flat from below is 0 %, not −0 %.)
      grade =
        (last.grade >= 0
          ? Math.max(0, Math.min(last.grade, toward))
          : Math.min(0, Math.max(last.grade, toward))) + 0;
      // The deadband — except for the last step onto 0 % itself, and the
      // first write, which is made whatever it is.
      const moved = Math.abs(grade - last.grade);
      if (!first && (moved === 0 || (grade !== 0 && moved < SIMULATION_GRADE_DEADBAND_PERCENT))) {
        return;
      }
    }
    // With nothing written and nothing to walk from, the target itself, which
    // is never further from flat than the road's own grade the driver would
    // have written — and `send` walks even that. The driver is told only
    // what was written.
    // #932: the walk is owed, so a fault mid-ease replaces a waiting write
    // (walked from the refused grade) with the confirmed grade itself.
    owed = true;
    fault = undefined;
    driver.restart(held(send(grade, at), at));
    changed();
  };

  /**
   * Whether a write interval has passed since `last`, the write {@link sent}
   * holds. ⚠️ **Not a pure check**: on a clock that came back behind that
   * write it rewrites {@link sent} as made at `at` and answers no, so the
   * interval is counted from here. That only ever delays a write.
   */
  const rebaseAndMayWriteAt = (
    last: { readonly grade: number; readonly at: number },
    at: number,
  ) => {
    if (last.at > at) sent = { grade: last.grade, at };
    return at - last.at >= SIMULATION_SETPOINT_INTERVAL_SECONDS;
  };

  return {
    state: snapshot,

    easeForPause(at: Seconds): void {
      if (stopped || writer.busy() || sent === undefined) return;
      // Flat is an ease only from a climb: on a descent it is the harder one.
      if (!(sent.grade > 0) || !rebaseAndMayWriteAt(sent, at)) return;
      easedForPause = true;
      fault = undefined;
      // Walked here and not by `send`, whose cut would be owed as a correction.
      // The driver is told by the first sample after the pause.
      send(limitGradeChange(sent.grade, 0, at - sent.at), at);
      changed();
    },

    sample(at: Seconds, distance: number, bounded = false): void {
      if (stopped) {
        return;
      }
      lastDistance = distance;
      // A correction's whole walk is owed from its first sample to the moment
      // the trainer is on the road's own grade again — which is usually AFTER
      // the correction: the rider is moved before the road under them turns.
      if (bounded) owed = true;
      // ⚠️ **Nothing is offered while a write is on the wire** (2026-12-15's
      // review). Every write walks from the grade last handed to the writer,
      // and that is the grade on the wire only while nothing waits behind it.
      // Offered into a busy writer, a write would wait, be coalesced onto, and
      // go out when the machine answered carrying every second of walk it had
      // waited — 8 % in one write to a machine that answers in four seconds,
      // and after a write that hung and failed, a step up and straight back
      // down. So a sample while a write is unanswered does nothing at all: the
      // driver keeps its rate limit and deadband, a correction stays owed, and
      // once the machine has answered the next sample steps one step from the
      // grade it answered (or, after a refusal, the one it last confirmed).
      if (writer.busy()) return;
      if (sent === undefined && control.startsFrom !== undefined) {
        const from = control.startsFrom();
        // The last ride's release is not over: nothing is written behind it.
        if (from === undefined) return;
        const descent = from < 0 ? from : undefined;
        if (descent !== heldBefore) {
          heldBefore = descent;
          driver.restart(held(firstFrom(), Number.NEGATIVE_INFINITY));
        }
      }
      // #5056: the ride goes on after a pause that eased the trainer, from the
      // grade it holds and a write interval after the last write. On a road
      // whose rides start at the gentler rate, back at that rate.
      if (easedForPause) {
        if (sent !== undefined) {
          if (!rebaseAndMayWriteAt(sent, at)) return;
          driver.restart(held(sent.grade, sent.at));
          if (options.walkFrom !== undefined) owed = true;
        }
        easedForPause = false;
      }
      // #3345: past a point-to-point route's end, eased to flat.
      const past = pastTheEnd(distance);
      if (past !== undefined) {
        easeToFlat(at, past);
        return;
      }
      // #2899, ADR 0087 D-6.4: with nothing written (the start of the ride, or
      // a write refused before any was confirmed) and a grade to walk from,
      // the first write is a step from that grade, never the road's at once.
      const first = sent === undefined && options.walkFrom !== undefined;
      const last = first ? { grade: firstFrom(), at: Number.NEGATIVE_INFINITY } : sent;
      if (first) owed = true;
      if (owed && last !== undefined) {
        // #782: toward the road at a bounded rate, on the driver's own clock.
        if (!(at - last.at >= SIMULATION_SETPOINT_INTERVAL_SECONDS)) return;
        const onRoad = roadGrade(road);
        // ⚠️ The time since the last write is capped at one write interval
        // (#928's review): on a steady climb the driver writes nothing for
        // minutes (its deadband), and a correction's first step measured from
        // that old write would carry the whole change in one — 8 % at once
        // after 81 s on the 4 % hill `trainer-wiring.test.tsx` §"#782" rides.
        const elapsed = Math.min(at - last.at, SIMULATION_SETPOINT_INTERVAL_SECONDS);
        const step = CORRECTION_GRADE_STEP_PERCENT_PER_SECOND * elapsed;
        const grade = Math.max(last.grade - step, Math.min(last.grade + step, onRoad));
        if (!bounded && grade === onRoad) owed = false;
        // The driver is told nothing it would believe it wrote, so when this
        // hands back it writes the road afresh rather than trusting a deadband
        // — walked from the grade the trainer was last asked for.
        // The first write is made whatever it is: the trainer has been told nothing yet.
        if (!first && Math.abs(grade - last.grade) < SIMULATION_GRADE_DEADBAND_PERCENT) {
          driver.restart(held(last.grade, last.at));
          return;
        }
        fault = undefined;
        driver.restart(held(send(grade, at), at));
        changed();
        return;
      }
      const setpoint = driver.sample({
        // The one conversion, and the whole of it. @see GradientSession.sample.
        at: unixSeconds(at),
        distance: metres(distance - road.origin),
      });
      if (setpoint === undefined) {
        // Too soon, unmoved, or the clock did not advance. The ordinary case on
        // a flat road and on fifty-nine of every sixty frames.
        return;
      }
      fault = undefined;
      send(setpoint.grade, at);
      changed();
    },

    follow(profile: RouteProfile, origin: number, turned: boolean): void {
      const before = road;
      road = { profile, origin };
      if (stopped || sent === undefined) return;
      // ADR 0087 D-6.4: walked, from the grade last written, at 1 % a second.
      // With nothing written yet there is nothing to walk from here: the first
      // write is the driver's, or with `walkFrom` a step from that grade
      // (`sample`), as at the start of the ride.
      if (
        turned ||
        Math.abs(roadGrade(road) - roadGrade(before)) >= SIMULATION_GRADE_DEADBAND_PERCENT
      ) {
        owed = true;
      }
    },

    stop(): void {
      if (stopped) {
        return;
      }
      stopped = true;
      // Empties the waiting slot so nothing new reaches the wire; a write
      // already in flight is on the wire and cannot be recalled.
      writer.close();
      void control.letGo().then(
        (outcome) => {
          if (outcome.kind === 'incomplete') {
            fault = RELEASE_INCOMPLETE_ROAD;
            changed();
          }
        },
        (error: unknown) => {
          fault = faultText(error);
          changed();
        },
      );
      changed();
    },

    settled: () => writer.idle(),
  };
}

/**
 * What a rider is told when the machine refused or did not answer the release's
 * Stop.
 */
const RELEASE_INCOMPLETE_ROAD =
  'The trainer did not confirm it let go of the road. It may still be holding resistance — ease off before you get off.';

/** A forget is running (`ride/controller.ts` §`mustWaitForForget`), and lifts by itself. */
const HELD_FOR_A_FORGET =
  'The hills are not being sent yet: Bluetooth is still finishing forgetting a trainer. The next gradient will be sent again.';

/**
 * This trainer is being let go so it can be forgotten — #728. Promises nothing
 * about the next gradient: once the forget goes through the trainer is gone.
 *
 * ⚠️ Claims only what the app did — held THIS gradient back and ASKED for the
 * release — because the fault outlives the hold (#729's review). The hold is
 * thrown only while the Stop is on the wire, but the sentence stays on screen
 * until the next sample replaces it, and by then the Stop may have landed or
 * been refused. "The trainer is being let go" was false in the second case,
 * where the machine may still be holding resistance and
 * `ride/controller.ts` §`unpair` tells the rider so.
 */
const HELD_WHILE_LETTING_GO =
  'That gradient was held back: this app asked the trainer to let go so it can be forgotten.';

/**
 * The ride controller was disposed and will write nothing again — #728, #695.
 * Permanent, so it promises nothing either. ⚠️ Nothing in production disposes
 * the controller today (it lives as long as the page), so a rider is not
 * expected to read this; it is worded truthfully all the same, because the
 * fallback said the trainer refused a gradient it never received.
 *
 * ⚠️ **It says nothing about resistance, on purpose** (#729's review). The
 * hold is thrown from the moment `dispose()` is called, while its Stop is
 * still on the wire, and the Stop can be refused — so "this app has let the
 * trainer go" would tell a rider on a machine that may still be holding
 * resistance that it had been released, which is the one thing
 * {@link RELEASE_INCOMPLETE_ROAD} exists to warn about. What is true in every
 * one of those states is that this app has stopped driving the trainer.
 */
const HELD_AFTER_LETTING_GO =
  'The hills are no longer being sent: this app has stopped driving the trainer.';

/**
 * The trainer this ride was driving has been detached — forgotten, or its
 * pairing undone — and is not connected to this app any more (#732). Promises
 * nothing about the next gradient, and says nothing about resistance: whether
 * the machine let go is what `ride/controller.ts` §`unpair` tells the rider.
 */
const HELD_AFTER_DISCONNECT =
  'The hills are no longer being sent: this trainer is not connected to this app any more.';

/**
 * The iOS app was in the background, where no gradient or draft reaches the
 * trainer — #1764, D-15 on #15. Lifts by itself on return, when the road the
 * rider is on then is sent. ⚠️ **Draft wording for the owner.**
 */
const HELD_IN_BACKGROUND_ROAD =
  'The hills were not sent while On Your Left was in the background. The road you are on now is sent when you come back.';

/**
 * A workout owns the control point, so the road is not sent under it — #4282.
 * Unreachable while the game is handed no gradient control during a workout;
 * worded so that it stays true if routing ever lets one through. Lifts when
 * the workout ends. ⚠️ **Draft wording for the owner.**
 */
const HELD_FOR_A_WORKOUT = 'The hills are not being sent while a workout is driving the trainer.';

/**
 * What a rider is told about a refused gradient.
 *
 * Deliberately not the raw error: a `SensorError` message names a GATT
 * characteristic, which means nothing on a screen. The same three cases
 * `workout/session.ts` §`faultText` tells apart, worded for the road rather
 * than for a target — a rider reading "the trainer refused that target" while
 * looking at a hill would go looking for a workout they are not riding.
 */
function faultText(error: unknown, grade?: number): string {
  // `ride/controller.ts` §`mustWaitForForget` (#718's second review, #721):
  // the app, not the machine, held the gradient back, so this does not say the
  // trainer refused anything. By class and first, never by the reason's words
  // (#724): until then this matched the substring "still being forgotten", so
  // rewording the controller's reason would have told the rider "The trainer
  // refused that gradient" with nothing going red.
  //
  // #728: the controller's other two holds are the app too, and each is worded
  // for what it is. Only a forget that is running lifts by itself, so only it
  // promises the next gradient: a trainer being let go to be forgotten is
  // usually gone once it has been, and a disposed controller writes nothing
  // again.
  if (error instanceof TargetHeldBack) {
    switch (error.hold) {
      case 'forget-running':
        return HELD_FOR_A_FORGET;
      case 'letting-go-to-forget':
        return HELD_WHILE_LETTING_GO;
      case 'let-go':
        return HELD_AFTER_LETTING_GO;
      case 'disconnected':
        return HELD_AFTER_DISCONNECT;
      case 'in-background':
        return HELD_IN_BACKGROUND_ROAD;
      case 'workout-running':
        return HELD_FOR_A_WORKOUT;
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('control-not-permitted') || message.includes('Control Not Permitted')) {
    return 'The trainer stopped accepting the road. Take control again on the Ride screen.';
  }
  // #4297: by the code, never the words. The client's message for a write it
  // refused unsent does not contain the code, so this matched nothing and the
  // rider read "The trainer refused that gradient" — which is every gradient
  // once a ride's automatic re-acquires are spent (#4282). A machine's `0x05`
  // carries the same code and is told above, by its words, first.
  if (isSensorError(error, 'control-not-held')) {
    return 'The trainer has not granted control, so the hills are not reaching it.';
  }
  // 2026-12-15: the protocol client's own procedure timeout says "did not
  // answer … within 5 s", which none of the words below match, so it is told
  // by its code: it was told as a refusal until then.
  if (
    isSensorError(error, 'control-timed-out') ||
    message.includes('timed out') ||
    message.includes('timeout')
  ) {
    return 'The trainer did not answer. The next gradient will be sent again.';
  }
  // #3104: and which gradient, and what refused it, where the protocol client
  // says. The owner's tablet showed this sentence just after a one-point
  // turnaround with nothing to tell a machine's answer from Bluetooth's.
  const refusal = controlRefusalOf(error);
  if (refusal !== undefined && grade !== undefined && Number.isFinite(grade)) {
    return `The trainer refused that gradient, ${grade.toFixed(1)} % (${refusalWords(refusal)}). The next one will be sent again.`;
  }
  return 'The trainer refused that gradient. The next one will be sent again.';
}

/**
 * What refused a gradient, in words — #3104. The machine's FTMS result by
 * name, so a screenshot says which; never the GATT characteristic.
 */
function refusalWords(refusal: ControlRefusal): string {
  if (refusal.by === 'attribute-protocol') return 'Bluetooth refused the write';
  switch (refusal.result) {
    case 'invalid-parameter':
      return 'it answered “invalid parameter”';
    case 'operation-failed':
      return 'it answered “operation failed”';
    case 'op-code-not-supported':
      return 'it answered “not supported”';
    default:
      return 'it answered with a code FTMS does not define';
  }
}
