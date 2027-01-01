// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the trainer game may ask of a trainer, and what it is told when it may
 * not ask — [#362](https://github.com/openzigs/onyourleft/issues/362).
 *
 * ## The defect this seam is the fix for
 *
 * The game computed a gradient, drew the hill, put the number on the HUD and
 * **never told the trainer**. Both halves of #90 — `packages/domain`'s
 * `createSimulationDriver` and `packages/sensors/protocol`'s
 * `createSimulationWriter` — were written, tested, green and reachable from
 * nothing under `apps/`. Measured on the wire rather than only in the source:
 * a whole ride on Android produced **252** inbound Indoor Bike Data
 * notifications from service `0x1826` and **zero** writes. A rider on a 6 %
 * climb felt exactly what they felt on the flat.
 *
 * ## Why this is a `*-port.ts`, and why that is the load-bearing part
 *
 * The suffix is what puts `readTrainer` under `WIRE003` (docs/agents/wiring-gate.md §4j), so a
 * later edit that stops the game asking for a trainer is a red gate rather than
 * a silent return to #362. That matters more here than anywhere else this
 * repository has put a port: the wiring gate's own §Limits say a **prop
 * threaded through JSX** is invisible to it, and this seam is threaded through
 * JSX — so the suffix buys the one rule that looks at the interface rather than
 * at the thread.
 *
 * ## What the game may command, and what it deliberately may not
 *
 * {@link GradientTrainer} is `setSimulationParameters` and `letGo` and
 * nothing else — narrowed for exactly the reason `workout/session.ts` narrows
 * `WorkoutTrainer`: **a method that is not on the type cannot be called by a
 * later edit**. The component that drives gradients cannot ask for control,
 * and that is unchanged by #503.
 *
 * ## Who asks for control, and when — #503
 *
 * ⚠️ **This note used to say the game never asks, and a reviewer who remembers
 * that is reading the old file.** Until [#503](https://github.com/openzigs/onyourleft/issues/503)
 * it read: *"`requestControl()` is a thing the *rider* does — a game screen
 * that took control on its own would be the screen deciding to apply physical
 * resistance to somebody, which CLAUDE.md §6 rules out and
 * `RideController.startWorkout` already rules out for the workout path."* So
 * the game had no way to ask, and its `no-control` notice sent the rider to
 * the Ride screen — where the only *Ask the trainer for control* lived inside
 * the ERG panel. On the owner's tablet that read as "set an ERG before the
 * game will work", which was never true.
 *
 * **What changed is who is deciding, not the rule.** §6's concern is a
 * *screen* deciding by itself to put resistance on a person. Pressing *Ride*
 * on a picker that has just said *"your trainer will follow this route's
 * hills"* ({@link trainerRoadPromise}) is the rider asking for resistance, with
 * the same informed intent the Ride screen's button carries. So
 * {@link GameTrainerPort.askForControlOnRide} exists, and `GameView` calls it from
 * the Ride press and from nowhere else — entering the game screen still asks
 * nothing and writes nothing. It goes through the ride controller's own
 * `requestTrainerControl`, never a second path to the control point
 * ({@link gameTrainerPortOver}).
 *
 * ⚠️ **And since [#3616](https://github.com/openzigs/onyourleft/issues/3616)
 * the workout path is the same, so the quotation above no longer holds for
 * it either.** The owner's ruling of 2026-12-01: a workout's *Ride*, pressed
 * on a screen that says a workout asks for control when Ride is pressed
 * (`ride/TrainerPanel.tsx` §`controlSentence`) and that the trainer will
 * follow the workout's power (`ride/WorkoutPanel.tsx`
 * §`WORKOUT_TRAINER_PROMISE`), is the rider's
 * request for resistance as this press is, so `RideController.rideWorkout`
 * asks for control through the same `requestTrainerControl` and then starts
 * the workout. A press covers both paths now; `RideController.startWorkout`
 * still refuses without control, for any caller that is not a press.
 *
 * Every refusal that makes this safe is unchanged: a running workout keeps the
 * control point and is never asked over (`workout` is decided first, and
 * {@link gameTrainerPortOver} refuses as well); a machine without simulation
 * mode, or with no control point, is never asked or written to; a trainer that
 * refuses is said in a sentence ({@link trainerRoadNotice}, `riding`); and the
 * one release (#372) is untouched — nothing takes control back after it.
 *
 * ⚠️ **`stop` was on this type until #372, and `letGo` replaced it** — not
 * because it sends something different (both are an FTMS Stop, since #442 was
 * re-scoped away from a Reset) but because `letGo` is the ride controller's ONE
 * release, so a game ride that ends is joined with any release already in
 * flight and a refused one is reported like every other. `gradient.ts` calls it
 * from its `stop` alone, once, after which it writes nothing. The bare
 * `reset()` stays off this type: it revokes control, and on the trainer
 * measured it cleared nothing a Stop did not.
 *
 * ⚠️ **`setTargetPower` is absent too, and that is not an oversight.** ERG and
 * simulation are two different things the same machine can be told; the game
 * drives the second one only, and the first belongs to the workout session.
 */

import type {
  GeographicPosition,
  GradePercent,
  LapRaceModelRecord,
  PacerDecisionRecord,
  TimeInZones,
  Watts,
  WorkoutRescue,
} from '@onyourleft/domain';
import {
  ridableRouteId,
  type GroupRideFact,
  type RoomRaceFact,
  type RouteId,
} from '@onyourleft/store';
import type { TrainerControl } from '@onyourleft/sensors/protocol';

import type { CourseLineEvent, LapFigures } from '../recording/laps';
import type { RideTotals } from '../recording/totals';
import { rideInProgress, type PacerRideFacts, type RidePhase } from '../ride/controller';

import type { GhostOutcome } from './ghost-outcome-kind';
import type { SoloDraftState } from './solo-draft';
import type { WorkoutHold } from '../workout/hold-text';
import { planChangeMayBeSpoken, type WaitingReplan } from '../workout/replan-text';
import type { WorkoutGraphInput } from '../workout/workout-graph';

/**
 * The trainer, narrowed to the two commands a ride in the game may give it.
 *
 * @see the module note for why the other methods of `TrainerControl` are
 * unreachable from here, and why `letGo` rather than `stop` (#372).
 */
export type GradientTrainer = Pick<TrainerControl, 'setSimulationParameters' | 'letGo'> & {
  /**
   * The grade the ride's first write is walked from, `undefined` for "not yet"
   * — `ride/controller.ts` §`GradientControl`. It asks nothing of the trainer.
   * Without it a ride is walked from flat.
   */
  readonly startsFrom?: () => GradePercent | undefined;
};

/**
 * What the paired trainer can be told about the road, right now.
 *
 * Six states rather than a boolean, because five of them are things a rider
 * can act on and they call for different sentences. #362's fourth criterion is
 * that a machine which does not offer simulation mode *"is **not** written to,
 * and the rider is told rather than left believing the road is flat"* — a
 * boolean could carry the first half and not the second.
 */
export type GameTrainerKind =
  /** No trainer is paired at all. A ride from a power meter is the ordinary case. */
  | 'none'
  /**
   * A workout is in progress, and it already owns the machine's control point.
   *
   * ⚠️ **Not a variation on `not-controllable`.** The trainer is controllable;
   * something else is controlling it. `RideSession` is mounted above the router
   * (`shell/AppShell.tsx`), so a workout started on the Ride screen keeps
   * ticking while the rider is in the game — and a game ride that also wrote
   * would put two writers about 1 Hz each on one characteristic, then release
   * it with an FTMS **Stop** that leaves the workout's clock running against a
   * machine which has stopped listening.
   * `ride/controller.ts`
   * §`simulationControl` refuses the handle; this is the sentence that goes
   * with the refusal.
   */
  | 'workout'
  /**
   * Paired, and it serves no control point or reported no power range.
   *
   * `ride/trainer.ts` returns `undefined` for both, and it is the same state as
   * far as the road is concerned: there is nothing to write to.
   */
  | 'not-controllable'
  /**
   * Controllable, and Fitness Machine Feature Target Setting **bit 13** is
   * clear — the machine does not accept Set Indoor Bike Simulation Parameters.
   *
   * ⚠️ The one state that must never be written to. #49's revision block:
   * *"Offering a control the trainer will refuse is worse than not offering
   * it."*
   */
  | 'no-simulation'
  /**
   * It would take a gradient, and the machine has not granted control.
   *
   * Before a ride: the rider's press on *Ride* asks for it (#503). During one:
   * it was asked for and the trainer did not grant it. See the module note.
   * Also where control was granted only for an owed Stop (#4551): the rider
   * has asked for none, so the press on *Ride* asks here too.
   */
  | 'no-control'
  /** Paired, controllable, offers simulation, and control is held. */
  | 'ready';

/** The trainer the game found, and what it may say to it. */
export interface GameTrainer {
  readonly kind: GameTrainerKind;
  /**
   * Present **only** when {@link GameTrainerKind} is `ready`.
   *
   * ⚠️ Not "present when a trainer exists". A control handed over in any other
   * state is a gradient waiting to be written to a machine that will refuse it
   * — or worse, one that will accept it having never said it could.
   */
  readonly control: GradientTrainer | undefined;
  /**
   * The last release the trainer did not confirm, if any (#372) — the ride
   * controller's `TrainerSnapshot.releaseFault`, carried to the route picker.
   *
   * ⚠️ Here because the game is where a ride that ends on a climb ends: a rider
   * who presses *End ride* lands on the picker, not on the Ride screen, and a
   * trainer that refused the Stop may still be holding the hill. Optional,
   * and absent in every state but the one that needs saying.
   */
  readonly releaseFault?: string | undefined;
  /**
   * Why the trainer did not grant control when the Ride press asked — #509.
   * The ride controller's `TrainerSnapshot.refusal`, which is the same text
   * the Ride screen shows: for example the Control Not Permitted guidance when
   * another app holds the machine, or a timeout. Present **only** when
   * {@link GameTrainerKind} is `no-control`, because that field is "why the
   * last setpoint was refused" and on a trainer that holds control it is about
   * an ERG target, not the road.
   *
   * ⚠️ A string the controller already rendered from the error's message —
   * never the error itself, and never anything a coordinate could be in.
   * `trainerRoadNotice` puts it in the in-ride sentence, because "press Ride
   * again" is the wrong instruction while another app has the trainer.
   */
  readonly refusal?: string | undefined;
  /**
   * `true` when {@link GameTrainerKind} is `workout` and that workout has
   * reached its END — #447, and #448's review. Absent otherwise.
   *
   * ⚠️ **The kind stays `workout`**, because a finished workout still holds
   * the control point until the rider ends it on the Ride screen
   * (`ride/controller.ts` §`simulationControl` refuses while it exists), so the
   * road notice is still true. What changes is the SOUND: a finished workout's
   * tone is silent and nothing will `rejoin` it, so a game ride that ends
   * while one is only finished may let the audio stop. `GameView` §`teardown`
   * re-reads this at the END of the ride for exactly that; nothing else here
   * reads it.
   */
  readonly workoutFinished?: true | undefined;
}

/** A trainer nothing can be said to. The state every non-trainer ride is in. */
export const NO_GAME_TRAINER: GameTrainer = { kind: 'none', control: undefined };

/** How the game reaches whatever trainer the rider paired on Devices (#659). */
export interface GameTrainerPort {
  /**
   * The trainer, as it is at this instant.
   *
   * Read **once per ride**, at the start, and held for its length — the same
   * rule `GameView` follows for the rider's mass and the ride's wind, and for
   * the same reason: a ride whose conditions could move under it is a different
   * claim from the deterministic one `simulation.ts` makes. Control lost
   * mid-ride therefore arrives as a **refused write**, which
   * `game/gradient.ts` reports rather than swallows.
   *
   * ⚠️ **One exception, and it decides no write**: `GameView` §`teardown` reads
   * it again as the ride ENDS, to ask whether a workout still needs the audio
   * awake (#447). Whether a workout was running when the ride began is the
   * wrong question there — it may have finished while the rider was riding.
   */
  readTrainer(): GameTrainer;
  /**
   * Ask the paired trainer for control — #503.
   *
   * ⚠️ **Called from the rider's press on *Ride* and from nowhere else**, and
   * only when {@link readTrainer} says `no-control`: never on mount, never for a
   * workout's trainer, never for a machine that cannot simulate. Mounting the
   * game asks nothing — that is the line between the rider deciding and the
   * screen deciding. See the module note.
   *
   * Resolves once the trainer has answered, either way. A refusal is not
   * thrown: the next {@link readTrainer} is what says whether control was
   * granted, so there is one source of truth for the ride's trainer state.
   *
   * ⚠️ On the port rather than on {@link GradientTrainer} so that `WIRE003`
   * (docs/agents/wiring-gate.md §4j) goes red if the game stops calling it, and so that the
   * component driving gradients still cannot ask.
   *
   * ⚠️ **Not called `requestControl`, and that is measured rather than a
   * taste.** `WIRE003` matches a call by NAME (`check-wiring.mjs` §Limits), and
   * `ride/controller.ts` calls `TrainerControl.requestControl` — so with this
   * method spelled that way, deleting `GameView`'s call left `check:wiring`
   * green. A name nothing else in production calls is what makes the gate able
   * to fire.
   */
  askForControlOnRide(): Promise<void>;
  /**
   * The stall rescue holding a running WORKOUT's target down, and why — or
   * `undefined` — #585.
   *
   * ⚠️ **Read on every frame, where {@link readTrainer} is read once per
   * ride**, and that is not a contradiction: this decides no write. The
   * workout keeps ticking above the router while the rider is in the game
   * (`GameTrainerKind` `workout`), and a stall eased by it mid-ride is a
   * change a rider riding the game must be told about as it happens — the
   * same thing `WorkoutPanel` shows on the Ride screen. A snapshot read: the
   * controller caches its snapshot, so this is a property access per frame.
   */
  workoutRescue(): WorkoutRescue | undefined;
  /**
   * The running workout's heart-rate hold, or `undefined` outside a hold
   * block — #1240, `RideWorkoutSnapshot.hold`. Read on every frame, like
   * {@link workoutRescue}, and for its reason: it decides no write. The HUD
   * shows its short line where the trainer line goes (a workout's trainer is
   * not simulating, so that place is free) and the HUD's one region says its
   * sentence. Optional, so a double that has no workout need not say so.
   */
  workoutHold?(): WorkoutHold | undefined;
  /**
   * An accepted re-plan waiting for the running workout's next block, or
   * `undefined` when none is — #1244, `RideWorkoutSnapshot.replan`. Read on
   * every frame, like {@link workoutHold}, and for its reason: it decides no
   * write. The HUD's one region says its sentence once, and `quiet` is
   * `workout/replan-text.ts` §`planChangeMayBeSpoken` answering "not now" for
   * where the workout is. Optional for {@link workoutHold}'s reason.
   *
   * While it answers, the HUD's actions show *Keep the plan*
   * ({@link keepThePlan}), so a rider does not leave the game to refuse a
   * change.
   */
  workoutPlanChange?(): { readonly waiting: WaitingReplan; readonly quiet: boolean } | undefined;
  /**
   * The revision of a waiting re-plan that a pause or a lost trainer
   * discarded in the block being ridden, or `undefined` — #1244,
   * `RideReplanSnapshot.discarded`. The HUD's one region says its one
   * sentence once (`workout/replan-text.ts` §`planDiscardedAnnouncement`).
   * Optional for {@link workoutHold}'s reason.
   */
  workoutPlanDiscarded?(): number | undefined;
  /**
   * *Keep the plan* — #1244, ADR 0048 D-7: drop the re-plan waiting for the
   * next block. The ride controller's own `keepThePlan`, which is what the
   * Ride screen's control calls: one path, and it writes nothing to the
   * trainer. A no-op when none is waiting. Optional for {@link workoutHold}'s
   * reason.
   */
  keepThePlan?(): void;
  /**
   * Whether the workout running now has re-plans ON and not yet switched
   * off — #1329: what puts *Switch re-plans off* on the HUD, as
   * `RideWorkoutSnapshot.replan` present and not `off` puts it on the Ride
   * screen. `false` with no controller, no workout, a finished one, and one
   * started with the switch off. Read on every frame, like
   * {@link workoutHold}. Optional for that method's reason.
   */
  workoutReplansOn?(): boolean;
  /**
   * *Switch re-plans off* — #1329, ADR 0048 D-7: the ride controller's own
   * `switchReplansOff`, which is what the Ride screen's control calls. From
   * the press nothing more is sent for the workout, a job in flight is
   * cancelled and a waiting move is dropped; it writes nothing to the
   * trainer. Optional for {@link workoutHold}'s reason.
   */
  switchReplansOff?(): void;
  /**
   * The workout in progress as its graph reads it, or `undefined` when there
   * is none or it has finished — #1307. The Ride screen's own snapshot object
   * (`RideWorkoutSnapshot`), so the HUD's strip and the panel's graph are one
   * picture of one record. Read on every render, like {@link workoutHold},
   * and for its reason: it decides no write. Optional for that method's
   * reason too.
   */
  runningWorkout?(): WorkoutGraphInput | undefined;
  /**
   * Whether the ride being RECORDED may stop if the screen goes off — #647,
   * `RideSnapshot.keepAliveFailed`: the platform refused the recording
   * service. `false` with no ride controller, and with no recording.
   *
   * ⚠️ Not about the trainer at all, and on this port anyway: it is the
   * game's one view of the ride controller, which `RideSession` keeps
   * recording above the router while the rider is in the game. Read on every
   * frame, like {@link workoutRescue}, and for its reason — it decides no
   * write, and a later successful ask clears it mid-ride. On the port rather
   * than a prop so that `WIRE003` (§4j) goes red if `GameView` stops reading
   * it; named so that nothing else in production calls a method of that name.
   */
  recordingMayStop(): boolean;
  /**
   * A game ride has ended, and this is how its race against the rider's own
   * best ended — #1042. `GameView` §`teardown` calls it once per ride that was
   * on the stage, by *End ride* or by leaving, with `ghost-outcome.ts`'s
   * LATCHED answer (or `undefined`: no ghost, or not settled).
   *
   * ⚠️ Not about the trainer, and on this port for {@link recordingMayStop}'s
   * reason: it is the game's one view of the ride controller, which keeps it
   * for the recording in progress so the result card can say it when that
   * recording is saved on the Ride screen (`ride/ride-result.ts`). Decides no
   * write. Named so nothing else in production calls a method of that name —
   * the controller's is `noteGameRideEnded` — so `WIRE003` goes red if
   * `GameView` stops calling it.
   *
   * `drafted` (#2425, ADR 0066 D-5.1): that the attempt the outcome settles
   * was ridden in the pacer's or the ghost's draft, latched with it.
   */
  gameRideEnded(outcome: GhostOutcome | undefined, drafted?: boolean): void;
  /**
   * A game ride has been put on the stage — #4317. `GameView` §`begin` calls
   * it once per ride, beside the simulation that makes §`teardown` call
   * {@link gameRideEnded}, so the two always pair. About the trainer: while a
   * game ride is open the ride controller does not ask a trainer that comes
   * back for control to send it the Stop an earlier ride owes
   * (`ride/controller.ts` §`wire`), and one it was already asking reads as
   * `no-control` here (#4551), so this ride's gradient handle never reaches a
   * machine the rider did not ask for. Writes nothing. Optional only so a
   * double with no controller need not say.
   */
  gameRideBegan?(): void;
  /**
   * The simulation stepped a solo ride with a draft to give — #2451, ADR 0066
   * D-5.3: its in-draft state and the metres behind it, on every frame, kept
   * by the ride controller (`noteSoloDraft`) so the saved ride says whether it
   * was drafted, and when. ⚠️ Not about the trainer, which never feels a draft
   * (D-7): on this port for {@link gameRideEnded}'s reason, and named so
   * nothing else in production calls a method of that name. Optional, as
   * {@link recordRoomRide} is; `gameTrainerPortOver` always supplies it.
   */
  soloDraftStepped?(draft: SoloDraftState): void;
  /**
   * The AI pacer logged one ask — #2712, ADR 0072 D-5: kept by the ride
   * controller (`notePacerDecision`) so the saved ride carries the pacer's
   * decision log. ⚠️ Not about the trainer, which no pacer decision reaches
   * (D-6): a closed-list record of what the pacer rode, why, and the times,
   * on this port for {@link gameRideEnded}'s reason, and named so nothing
   * else in production calls a method of that name. Optional, as
   * {@link soloDraftStepped} is; `gameTrainerPortOver` always supplies it.
   *
   * `ride` (#2712's review): what the log replays with beside it — the
   * pacer's W/kg, the route, the position and the wind — the same on every
   * record of one game ride.
   */
  pacerDecided?(record: PacerDecisionRecord, ride: PacerRideFacts): void;
  /**
   * Where the rider is on an open-world ride's street, on every frame —
   * #3059, the owner's ruling of 2026-11-22: kept by the ride controller
   * (`notePosition`) as the recording's position, so the saved ride shows
   * the streets actually ridden in History's map and its exports, private by
   * default and trimmed by zones where shared (ADR 0004, ADR 0090 R-4). ⚠️ Not
   * about the trainer, which no position reaches: on this port for
   * {@link gameRideEnded}'s reason, and named so nothing else in production
   * calls a method of that name. Optional, as {@link soloDraftStepped} is;
   * `gameTrainerPortOver` always supplies it.
   */
  rodeAt?(position: GeographicPosition): void;
  /**
   * A ride in a room is starting: make sure it is recorded — #785, the
   * owner's ruling of 2026-10-14, *"a ride in a room always records"* (the
   * ride controller's `recordForRoom`). Answers whether a recording is
   * running under it; `false` where there is no ride controller, or the last
   * ride could not be put away. ⚠️ Not about the trainer: on this port for
   * {@link gameRideEnded}'s reason, and named so nothing else in production
   * calls a method of that name. Optional, as {@link courseLine} is, so a
   * double with no recording need not say; `gameTrainerPortOver` always does.
   */
  recordRoomRide?(): Promise<boolean>;
  /**
   * The rider pressed *Ride* on the game's chooser, for a ride in no room —
   * #2381, the owner's ruling of 2026-11-08: a game ride is recorded by
   * default (#1221 offered *Record this ride* instead). A game ride is
   * recorded only by the Ride screen's recording (`RideSession`, above the
   * router), so a rider who rode the game with none running lost the ride
   * with only a dash to show for it. The ride controller's own
   * `recordForRoom` — the one way a game starts a recording, so the two
   * cannot drift apart: a recording or paused ride carries on, an idle
   * controller starts one, and a stopped ride whose save is done is put away
   * first. Answers whether a recording is now running. *End ride* asks
   * whether to save it or discard it (#2349).
   *
   * ⚠️ **Absent where there is no ride controller** (Safari, Firefox, plain
   * HTTP: `main.tsx` §`buildGameTrainerPort`), and that absence is what the
   * chooser reads to say this browser cannot record. A simulated ride and a
   * preview are handed no port at all (`GameView.tsx` §`useSimulatedRide`),
   * so they never reach this. Not about the trainer: on this port for
   * {@link gameRideEnded}'s reason, and named so nothing else in production
   * calls a method of that name. Writes nothing to the trainer.
   */
  recordGameRide?(): Promise<boolean>;
  /**
   * Why {@link recordGameRide} answered `false`, read from the ride
   * controller at that moment — #2381's review (round 3). The controller's
   * `recordForRoom` refuses whenever `canStartNewRide` does, and that is more
   * than one cause; the HUD says the true one (`GameView.tsx`
   * §`RIDE_NOT_RECORDED_TEXT`). `undefined` where the controller states none
   * of them, and the HUD then claims no reason. @see notRecordedReason
   */
  whyNotRecording?(): GameNotRecordedReason | undefined;
  /**
   * A ride in a private race ended, and this is what its room said of the
   * race — #785: kept with the recording and saved with the ride
   * (`RideFacts.race`). For {@link gameRideEnded}'s reason, on this port.
   */
  roomRaceEnded?(race: RoomRaceFact): void;
  /**
   * A ride's race with AI bots ended, and this is its record — #2710, ADR
   * 0071 D-4.4: kept with the recording and saved with the ride
   * (`RideFacts.lapRaces`), on this device only. Data only: nothing in it is
   * a trainer command, and this port writes it to no trainer.
   */
  lapRaceEnded?(race: LapRaceModelRecord): void;
  /**
   * A group ride stepped, and this is what the ride keeps of it — #3303, ADR
   * 0101: the line's seed, the average chosen, the size, the rules' version
   * and the line's log so far, told on every frame the group stepped so a
   * recording begun part-way through has it, and kept by the ride controller
   * (`noteGroupRide`) for the saved ride (`RideFacts.groupRide`), on this
   * device only. ⚠️ Not about the trainer, which a group ride never writes to
   * (ADR 0101 D-6.1): data only, on this port for {@link gameRideEnded}'s
   * reason, and named so nothing else in production calls a method of that
   * name. Optional, as {@link soloDraftStepped} is; `gameTrainerPortOver`
   * always supplies it.
   */
  groupRideStepped?(fact: GroupRideFact): void;
  /**
   * This frame was ridden in the open world — #3088, the owner's ruling of
   * 2026-11-25: told on every frame of an open-world ride, so the recording
   * under it is marked (the ride controller's `noteOpenWorld`) and the saved
   * ride is matched against no segment. Every frame rather than once, so a
   * recording started part-way through the ride is marked too. ⚠️ Not about
   * the trainer: it carries nothing, on this port for {@link gameRideEnded}'s
   * reason, and named so nothing else in production calls a method of that
   * name. Optional, as {@link soloDraftStepped} is; `gameTrainerPortOver`
   * always supplies it.
   */
  rodeOpenWorld?(): void;
  /**
   * This frame was ridden on this route — #4351, ADR 0112 D-8.2: the id of a
   * saved route, or of a built-in circuit, level or preset. Told on every
   * frame of a started ride on one, for {@link rodeOpenWorld}'s reason, so the
   * recording under it is linked to it (the ride controller's `noteRoute`)
   * and the saved ride is found by `listRouteAttempts`. ⚠️ Not about the
   * trainer: on this port for {@link gameRideEnded}'s reason. Optional, as
   * {@link rodeOpenWorld} is; `gameTrainerPortOver` always supplies it.
   */
  rodeRoute?(id: string): void;
  /**
   * This frame was ridden in a room that drafts, at this draft strength —
   * #4591, the owner's ruling of 2026-12-20: whole percent, the room's own in
   * a race and the rider's in a group ride (`net/room-session.ts`
   * §`draftStrength`). Told on every frame of a started ride in such a room,
   * so the saved ride says the strength ridden, and its range if it changed
   * (the ride controller's `noteRoomDraftStrength`). ⚠️ Not about the
   * trainer, which no strength reaches: on this port for
   * {@link gameRideEnded}'s reason. Optional, as {@link rodeRoute} is;
   * `gameTrainerPortOver` always supplies it.
   */
  roomDraftStepped?(percent: number): void;
  /**
   * Whether the recording under this ride is PAUSED by the rider — #1360's
   * review (N1): the game says so while it rides in a room, and resumes
   * nothing (#516). `false` with nothing recording. Read through
   * {@link watchRide}, like the moving time. Optional, as
   * {@link recordRoomRide} is; `gameTrainerPortOver` always says.
   */
  recordingPaused?(): boolean;
  /**
   * Whether that pause is the rider's own, and not the recorder's automatic
   * pause — #3621, the owner's ruling of 2026-12-03. A paused group ride
   * stands still, rider and group. Pedalling ends an automatic pause, a
   * recovered ride's included, so nothing need be said of one; the rider's
   * own, made on the Ride screen before the game, ends only at a resume, so
   * the game says it is paused and offers {@link resumeRecording}. Read
   * through {@link watchRide}. Optional, as {@link recordingPaused} is;
   * `gameTrainerPortOver` always says.
   */
  recordingPausedByRider?(): boolean;
  /**
   * The HUD's *Pause* pausing the recording under the ride — #2656. The ride
   * controller's own `pause()`, the one the Ride screen's *Pause* calls, so a
   * pause in the game is the same pause: *Moving* stops, the engine takes no
   * reading until it resumes, and the saved ride carries the pause as paused
   * time rather than as the trainer's zeros.
   *
   * Answers whether it paused one: `false` with nothing recording, and with
   * a recording already paused — by the rider on the Ride screen, by the
   * engine's auto-pause, or after a recovery — which it leaves as it was, so
   * {@link resumeRecording} is called only for a pause made here (#516: a
   * pause somebody else made is not resumed for them).
   *
   * ⚠️ **What it sends the trainer is what the Ride screen's *Pause* sends.**
   * On a ride with no workout, nothing: the controller's `pause()` writes no
   * target. The game eases the trainer itself, by the gradient session it
   * already drives it with (#5056, `gradient.ts` §`easeForPause`). Under a
   * running workout the workout pauses with the ride, so the next tick eases
   * the machine to its floor and {@link resumeRecording} writes the interval's
   * target again (`ride/controller.ts` §`tick`, `workout/session.ts` §`pause`,
   * #441's ease) — the owner's ruling on #2667, 2026-11-15, and pinned write for
   * write against the Ride screen's in `pause-clocks-wiring.test.tsx`.
   * Optional, as {@link recordingPaused} is;
   * `gameTrainerPortOver` always supplies it, and `WIRE003` goes red if
   * `GameView` stops calling it.
   */
  pauseRecording?(): Promise<boolean>;
  /**
   * The HUD's *Resume* resuming the recording that {@link pauseRecording}
   * paused — #2656. The controller's own `resume()`; nothing when the
   * recording is not paused. `GameView` calls it only for a pause its own
   * *Pause* made, and, since #3621, for the rider's press of *Resume* on a
   * group ride's paused notice ({@link recordingPausedByRider}): the rider's
   * own press, so #516 holds.
   */
  resumeRecording?(): Promise<void>;
  /**
   * The moving time of the ride being RECORDED, in seconds — or `undefined`
   * when no ride is in progress (recording or paused) — #1111.
   *
   * ⚠️ **The recorder's own figure, and the HUD has no other clock.** It is
   * `RideSnapshot.movingSeconds`, which is the recorder session's
   * `movingTime` — counted on the ride's own clock (`ride/controller.ts`
   * §`rideSeconds`), held still through a pause and an auto-pause, and the
   * number `recording/finish.ts` writes into the saved activity. A game ride
   * that is not being recorded has none, and the HUD says so with a dash
   * rather than inventing one from the simulation's clock.
   *
   * ⚠️ The game's own *Pause* pauses the simulation AND, since #2656, the
   * recording ({@link pauseRecording}): until then it paused the simulation
   * only, a trainer's flywheel still turning counted as movement, and this
   * figure ran on through the pause. The recording is still the Ride
   * screen's (`RideSession`, above the router), and its auto-pause is what
   * stops this figure when the rider stops without pressing anything. So
   * this is the time the saved ride will say, which is the point of reading
   * it — and why the HUD does not read it on the frame alone: see
   * {@link watchRide}.
   *
   * A snapshot read, a property access. On the port for
   * {@link recordingMayStop}'s reason — `WIRE003` goes red if `GameView` stops
   * reading it — and named so nothing else in production calls it.
   */
  rideMovingSeconds(): number | undefined;
  /**
   * The ELAPSED time of the ride being recorded, in seconds — pauses included
   * — or `undefined` when no ride is in progress — #2072. The recorder's own
   * figure again, `RideSnapshot.elapsedSeconds`, which is the recorder
   * session's `elapsedTime` and the number the saved activity's elapsed time
   * is written from; {@link rideMovingSeconds} says why the HUD has no other
   * clock. Read through {@link watchRide} like the moving time. Optional, as
   * {@link rideLapSeconds} is, so a double with no recording need not say;
   * `gameTrainerPortOver` always supplies it, and `WIRE003` goes red if
   * `GameView` stops calling it.
   */
  rideElapsedSeconds?(): number | undefined;
  /**
   * The ride so far — distance, climb and average power — of the ride being
   * recorded, or `undefined` when no ride is in progress — #2076. The
   * recorder's own, `RideSnapshot.totals`: `recording/totals.ts` §`rideTotals`
   * over the series and laps the saved ride is written from, so the HUD's
   * *Distance*, *Climbed* and *Avg power* are the saved ride's. Read through
   * {@link watchRide}, as the moving time is. Optional, as
   * {@link rideElapsedSeconds} is; `gameTrainerPortOver` always supplies it.
   */
  rideTotals?(): RideTotals | undefined;
  /**
   * How long the ride being recorded has spent in each power zone of
   * `threshold`, or `undefined` when no ride is in progress — #2077's
   * time-in-zone bar. The recorder's own, `RideController.powerZoneTime`:
   * `timeInZones` over the power channel the saved ride stores, which is what
   * the Analysis screen's zone chart reads it by. Read through {@link watchRide}.
   */
  ridePowerZoneTime?(threshold: Watts): TimeInZones | undefined;
  /**
   * Be told whenever the ride controller's state changes — #1111's review.
   * Returns the call that stops telling.
   *
   * ⚠️ **What keeps the moving time current while the GAME is paused.** The
   * render loop does not run while the game is paused, so a figure read only
   * during the tick's render froze at the press — while the recording, which
   * the game's Pause did not pause before #2656, went on counting until its
   * own auto-pause, or for as long as the rider kept pedalling. `GameView` reads
   * {@link rideMovingSeconds} through `useSyncExternalStore` over this, so the
   * HUD re-renders on the controller's own tick (once a second, on the ride's
   * clock) whatever the game is doing. A notification, not a clock: the
   * figure is still the recorder's.
   *
   * On the port for {@link recordingMayStop}'s reason, and named so nothing
   * else in production calls a method of that name — the controller's is
   * `subscribe` — so `WIRE003` goes red if `GameView` stops calling it.
   */
  watchRide(listener: () => void): () => void;
  /**
   * The rider left the line of a course, crossed it, or ended the game ride
   * part-way round — #1312. `GameView` calls it with `course-laps.ts`'s
   * events; the answer is every lap of the RECORDING so far, the one that
   * just ended last, or `undefined` when this call ended none or nothing is
   * being recorded.
   *
   * ⚠️ **The lap's figures come back from the recording, never from the
   * game**: its time is the recorder's moving time and its averages are over
   * the recorder's samples (`recording/laps.ts`). Its times, distance and
   * climb are the row the ride's page lists afterwards; its averages are
   * worked out again when the ride is saved, from the samples the save
   * writes, so they are that row's unless a reading landed in the lap's last
   * slots after the line was crossed (`laps.ts`, "Worked out twice"). The
   * game supplies only what the course knows — how long the lap is and how
   * much it climbs.
   *
   * Not about the trainer, and on this port for {@link recordingMayStop}'s
   * reason. Named so nothing else in production calls a method of that name —
   * the controller's is `noteCourseLine` — so `WIRE003` goes red if
   * `GameView` stops calling it. Optional, like {@link workoutHold}, so a
   * double with no recording need not say so; `gameTrainerPortOver` always
   * supplies it.
   */
  courseLine?(event: CourseLineEvent): readonly LapFigures[] | undefined;
  /**
   * The moving time of the course lap in progress, in seconds — #1312:
   * `RideSnapshot.courseLapSeconds`, the recorder's clock again
   * ({@link rideMovingSeconds}), so the lap time on the HUD stops when the
   * ride's does. `undefined` with no lap open or nothing recording. Read
   * through {@link watchRide} like the moving time, and optional for
   * {@link courseLine}'s reason.
   */
  rideLapSeconds?(): number | undefined;
  /**
   * The average power of the course lap in progress — #2263, the lap splits'
   * *Now* row: `RideSnapshot.courseLapAveragePower`, the recorder's readings
   * since the line by the rule the lap's own figure is worked out by when it
   * ends, so *Now* at the line is what *Last* then shows. `undefined` with no
   * lap open, nothing recording, or no power reading in the lap yet. Read
   * through {@link watchRide}, and optional for {@link courseLine}'s reason.
   */
  rideLapAveragePower?(): Watts | undefined;
  /**
   * The recording under this game ride, as the end-of-ride question needs it
   * — #2349: `undefined` when nothing is being recorded, and otherwise
   * whether it holds anything to save (`recording/finish.ts`: one sample).
   * The question offers *Save ride* only when it does. A snapshot read.
   *
   * ⚠️ Not about the trainer: on this port for {@link gameRideEnded}'s
   * reason, and named so nothing else in production calls a method of that
   * name. Optional, as {@link rideLapSeconds} is; `gameTrainerPortOver`
   * always supplies the three of #2349.
   */
  rideRecording?(): { readonly savable: boolean } | undefined;
  /**
   * *Save ride*, answered in the game — #2349. The ride controller's own Stop,
   * `armStop` then `confirmStop`: the same release of the trainer, the same
   * save and the same result card on the Ride screen as a Stop pressed there.
   * Nothing when nothing is being recorded. `GameView` calls it AFTER its own
   * `teardown`, so the outcome of the ride's race is noted first
   * ({@link gameRideEnded}) and saved with it.
   */
  saveRideRecording?(): Promise<void>;
  /**
   * *Discard ride*, answered twice in the game — #2349. The ride controller's
   * own discard (`armStop`, `armDiscard`, `confirmDiscard`): the trainer
   * released as a Stop releases it, and the recording deleted from this device
   * instead of saved. Answers whether it is gone; `true` also when nothing was
   * being recorded, so there was nothing to delete.
   */
  discardRideRecording?(): Promise<boolean>;
}

/** What {@link gameTrainerFrom} reads of the ride screen's `TrainerSnapshot`. */
interface TrainerFacts {
  readonly paired: boolean;
  readonly controllable: boolean;
  readonly canSimulate: boolean;
  readonly hasControl: boolean;
  /** #4551: that control is an owed Stop's, and the rider has asked for none. */
  readonly controlNotAskedFor?: boolean;
  readonly releaseFault?: string | undefined;
  /** Why the last request was refused — #509. @see GameTrainer.refusal */
  readonly refusal?: string | undefined;
}

/**
 * What {@link gameTrainerPortOver} needs of the ride controller — the one
 * `main.tsx` builds, so a rider pairs once and the game finds it.
 */
interface GameTrainerSource {
  getSnapshot(): {
    readonly trainer: TrainerFacts;
    readonly workout:
      | ({
          readonly status: string;
          readonly rescue: WorkoutRescue | undefined;
          readonly hold?: WorkoutHold | undefined;
          /** #1244: an accepted re-plan waiting for the next block, or one discarded. */
          readonly replan?:
            | {
                readonly waiting: WaitingReplan | undefined;
                readonly discarded?: number | undefined;
                /** #1329: switched off for the rest of the workout. */
                readonly off?: boolean | undefined;
              }
            | undefined;
          // #1307: the rest of what the graph reads. Partial only so a source
          // with no graph in it need not say; the ride controller says all of it.
        } & Partial<WorkoutGraphInput>)
      | undefined;
    /** #647. Optional here only so a source with no recording need not say. */
    readonly keepAliveFailed?: boolean;
    /**
     * #1111: whether a ride is in progress, and its moving time. Optional for
     * {@link keepAliveFailed}'s reason; a source that says neither has no
     * moving time to show.
     */
    readonly phase?: RidePhase;
    /** #2349. @see GameTrainerPort.rideRecording */
    readonly sampleCount?: number;
    readonly movingSeconds?: number;
    /** #2072. @see GameTrainerPort.rideElapsedSeconds */
    readonly elapsedSeconds?: number;
    /** #1312. @see GameTrainerPort.rideLapSeconds */
    readonly courseLapSeconds?: number | undefined;
    /** #2263. @see GameTrainerPort.rideLapAveragePower */
    readonly courseLapAveragePower?: Watts | undefined;
    /** #2076. @see GameTrainerPort.rideTotals */
    readonly totals?: RideTotals | undefined;
    /** #2381, round 3. @see notRecordedReason. Optional for {@link keepAliveFailed}'s reason. */
    readonly storage?: string;
    readonly stopping?: boolean;
    readonly saveState?: string;
  };
  simulationControl(): GradientTrainer | undefined;
  requestTrainerControl(): Promise<void>;
  /** #1111. @see GameTrainerPort.watchRide */
  subscribe(listener: () => void): () => void;
  /** #2077. @see GameTrainerPort.ridePowerZoneTime. Optional for a source with no recording. */
  powerZoneTime?(threshold: Watts): TimeInZones | undefined;
  /** #1042. @see GameTrainerPort.gameRideEnded */
  noteGameRideEnded(outcome: GhostOutcome | undefined, drafted?: boolean): void;
  /** #4317. @see GameTrainerPort.gameRideBegan */
  noteGameRideBegan?(): void;
  /** #2451. @see GameTrainerPort.soloDraftStepped. Optional for a source with no recording. */
  noteSoloDraft?(reading: SoloDraftState): void;
  /** #2712. @see GameTrainerPort.pacerDecided. Optional for a source with no recording. */
  notePacerDecision?(record: PacerDecisionRecord, ride: PacerRideFacts): void;
  /** #3059. @see GameTrainerPort.rodeAt. Optional for a source with no recording. */
  notePosition?(position: GeographicPosition): void;
  /**
   * #785. @see GameTrainerPort.recordRoomRide, GameTrainerPort.roomRaceEnded.
   * Optional only so a double with no recording need not say; the ride
   * controller `main.tsx` hands over has both.
   */
  recordForRoom?(): Promise<boolean>;
  noteRoomRace?(race: RoomRaceFact): void;
  /** #2710. @see GameTrainerPort.lapRaceEnded */
  noteLapRace?(race: LapRaceModelRecord): void;
  /** #3088. @see GameTrainerPort.rodeOpenWorld. Optional for a source with no recording. */
  noteOpenWorld?(): void;
  /** #3303. @see GameTrainerPort.groupRideStepped. Optional for a source with no recording. */
  noteGroupRide?(fact: GroupRideFact): void;
  /** #4351. @see GameTrainerPort.rodeRoute. Optional for a source with no recording. */
  noteRoute?(route: RouteId): void;
  /** #4591. @see GameTrainerPort.roomDraftStepped. Optional for a source with no recording. */
  noteRoomDraftStrength?(percent: number): void;
  /**
   * #2656. @see GameTrainerPort.pauseRecording, GameTrainerPort.resumeRecording.
   * Optional for {@link recordForRoom}'s reason; the ride controller has both.
   */
  pause?(): Promise<void>;
  resume?(): Promise<void>;
  /** #3621. @see GameTrainerPort.recordingPausedByRider. Optional as {@link pause} is. */
  pausedByRider?(): boolean;
  /**
   * #1312. @see GameTrainerPort.courseLine. Optional for
   * {@link GameTrainerSource.getSnapshot}'s `keepAliveFailed` reason: a source
   * with no recording has no laps. The ride controller always has it.
   */
  noteCourseLine?(event: CourseLineEvent): readonly LapFigures[] | undefined;
  /**
   * #1244. @see GameTrainerPort.keepThePlan. Optional only so a double with
   * no workout need not say; the ride controller `main.tsx` hands over has it.
   */
  keepThePlan?(): void;
  /** #1329. @see GameTrainerPort.switchReplansOff. Optional for {@link keepThePlan}'s reason. */
  switchReplansOff?(): void;
  /**
   * #2349. @see GameTrainerPort.saveRideRecording, GameTrainerPort.discardRideRecording.
   * Optional for {@link keepThePlan}'s reason; the ride controller has all four.
   */
  armStop?(): void;
  confirmStop?(): Promise<void>;
  armDiscard?(): void;
  confirmDiscard?(): Promise<boolean>;
}

/**
 * Why the ride controller refused to start a recording for a game ride — #2381,
 * round 3. Each is a cause `canStartNewRide` refuses on (`ride/controller.ts`),
 * and each has the Ride screen's own sentence for the same state
 * (`views/RideView.tsx` §`StoppedNotice`, §`StorageNotice`).
 */
export type GameNotRecordedReason =
  /** The ride before is stopping, or its save is still running. */
  | 'still-saving'
  /** The ride before could not be added to the activities (`saveState` `failed`). */
  | 'not-saved'
  /** The device has no room left (`storage` `quota-exceeded`). */
  | 'device-full'
  /** The ride before's last checkpoint did not save (`storage` `failed`). */
  | 'checkpoint-failed';

/**
 * {@link GameNotRecordedReason} from a ride controller's snapshot — #2381,
 * round 3. In the Ride screen's own order (`StoppedNotice`): the storage
 * first, because a ride whose last seconds are only in this tab is the case a
 * rider must not misread as "wait"; then a save still running; then a save
 * that failed. `undefined` unless the ride before is stopped — nothing else
 * makes `recordForRoom` refuse — or where the snapshot says none of these.
 */
export function notRecordedReason(snapshot: {
  readonly phase?: RidePhase;
  readonly storage?: string;
  readonly stopping?: boolean;
  readonly saveState?: string;
}): GameNotRecordedReason | undefined {
  if (snapshot.phase !== 'stopped') return undefined;
  if (snapshot.storage === 'quota-exceeded') return 'device-full';
  if (snapshot.storage !== undefined && snapshot.storage !== 'ok') return 'checkpoint-failed';
  if (snapshot.stopping === true || snapshot.saveState === 'saving') return 'still-saving';
  if (snapshot.saveState === 'failed') return 'not-saved';
  return undefined;
}

/** Whether a source's workout says enough to draw — the ride controller's always does. */
function isDrawable(workout: Partial<WorkoutGraphInput>): workout is WorkoutGraphInput {
  return workout.timeline !== undefined && workout.elapsedSeconds !== undefined;
}

/** What {@link GameTrainerPort.watchRide} returns with no ride controller: nothing to stop. */
const NOT_WATCHING = (): void => undefined;

/**
 * The game's trainer port over a ride controller, or over none — #362, #503.
 *
 * ⚠️ **The SAME controller the Ride screen uses**, so the request is the
 * controller's existing `requestTrainerControl` — one path to the control
 * point, with its refusal recorded where the Ride screen reads it too.
 *
 * @param controller `undefined` where there is no ride controller at all —
 * Safari, Firefox, a page served over plain HTTP.
 */
export function gameTrainerPortOver(controller: GameTrainerSource | undefined): GameTrainerPort {
  // #1221: bound once, so the port has the method exactly when the source does.
  const recordFor =
    controller?.recordForRoom === undefined ? undefined : controller.recordForRoom.bind(controller);
  const readTrainer = (): GameTrainer => {
    // One snapshot read for both answers, so the workout state and the
    // trainer state cannot be a tick apart.
    const snapshot = controller?.getSnapshot();
    return gameTrainerFrom(
      snapshot?.trainer,
      controller?.simulationControl(),
      snapshot?.workout !== undefined,
      // #447: read only for the audio, at the end of a game ride.
      snapshot?.workout?.status === 'finished',
    );
  };
  return {
    readTrainer,
    askForControlOnRide: async () => {
      // ⚠️ Re-decided here rather than trusted from the caller: a workout that
      // started between the picker's read and this press owns the control
      // point, and a Request Control over it is a second client taking the
      // machine from a running workout.
      if (controller === undefined || readTrainer().kind !== 'no-control') {
        return;
      }
      await controller.requestTrainerControl();
    },
    workoutRescue: () => controller?.getSnapshot().workout?.rescue,
    workoutHold: () => controller?.getSnapshot().workout?.hold,
    workoutPlanChange: () => {
      const workout = controller?.getSnapshot().workout;
      const waiting = workout?.replan?.waiting;
      if (workout === undefined || waiting === undefined) {
        return undefined;
      }
      // A source that says where the workout is has the silence rule applied;
      // the ride controller always does.
      return {
        waiting,
        quiet: isDrawable(workout)
          ? !planChangeMayBeSpoken(workout.timeline, workout.elapsedSeconds)
          : false,
      };
    },
    workoutPlanDiscarded: () => controller?.getSnapshot().workout?.replan?.discarded,
    keepThePlan: () => {
      controller?.keepThePlan?.();
    },
    workoutReplansOn: () => {
      const workout = controller?.getSnapshot().workout;
      return (
        workout !== undefined &&
        workout.status !== 'finished' &&
        workout.replan !== undefined &&
        workout.replan.off !== true
      );
    },
    switchReplansOff: () => {
      controller?.switchReplansOff?.();
    },
    runningWorkout: () => {
      const workout = controller?.getSnapshot().workout;
      if (workout === undefined || workout.status === 'finished') {
        return undefined;
      }
      // ⚠️ The snapshot's own object, never a copy: the graph memoises its
      // geometry on it, and the HUD renders on every frame.
      return isDrawable(workout) ? workout : undefined;
    },
    recordingMayStop: () => controller?.getSnapshot().keepAliveFailed ?? false,
    gameRideBegan: () => {
      controller?.noteGameRideBegan?.();
    },
    gameRideEnded: (outcome, drafted) => {
      controller?.noteGameRideEnded(outcome, drafted);
    },
    soloDraftStepped: (draft) => {
      controller?.noteSoloDraft?.(draft);
    },
    pacerDecided: (record, ride) => {
      controller?.notePacerDecision?.(record, ride);
    },
    rodeAt: (position) => {
      controller?.notePosition?.(position);
    },
    recordRoomRide: async () => (await controller?.recordForRoom?.()) ?? false,
    // #1221, #2381: present only where something can record. @see GameTrainerPort.recordGameRide
    ...(recordFor === undefined ? {} : { recordGameRide: () => recordFor() }),
    // #2381, round 3: why it refused, from the same controller.
    whyNotRecording: () => {
      const snapshot = controller?.getSnapshot();
      return snapshot === undefined ? undefined : notRecordedReason(snapshot);
    },
    roomRaceEnded: (race) => {
      controller?.noteRoomRace?.(race);
    },
    rodeOpenWorld: () => {
      controller?.noteOpenWorld?.();
    },
    groupRideStepped: (fact) => {
      controller?.noteGroupRide?.(fact);
    },
    rodeRoute: (id) => {
      controller?.noteRoute?.(ridableRouteId(id));
    },
    roomDraftStepped: (percent) => {
      controller?.noteRoomDraftStrength?.(percent);
    },
    lapRaceEnded: (race) => {
      controller?.noteLapRace?.(race);
    },
    recordingPaused: () => controller?.getSnapshot().phase === 'paused',
    recordingPausedByRider: () => controller?.pausedByRider?.() ?? false,
    pauseRecording: async () => {
      // Only a recording that is recording: one already paused is left as
      // whoever paused it left it. @see GameTrainerPort.pauseRecording
      if (controller?.pause === undefined || controller.getSnapshot().phase !== 'recording') {
        return false;
      }
      await controller.pause();
      return true;
    },
    resumeRecording: async () => {
      if (controller?.resume === undefined || controller.getSnapshot().phase !== 'paused') {
        return;
      }
      await controller.resume();
    },
    watchRide: (listener) => controller?.subscribe(listener) ?? NOT_WATCHING,
    courseLine: (event) => controller?.noteCourseLine?.(event),
    rideLapSeconds: () => {
      // The phase and the time from one snapshot, as the moving time's are.
      const snapshot = controller?.getSnapshot();
      return snapshot?.phase !== undefined && rideInProgress(snapshot.phase)
        ? snapshot.courseLapSeconds
        : undefined;
    },
    rideLapAveragePower: () => {
      // #2263: the phase and the power from one snapshot, as the lap's time is.
      const snapshot = controller?.getSnapshot();
      return snapshot?.phase !== undefined && rideInProgress(snapshot.phase)
        ? snapshot.courseLapAveragePower
        : undefined;
    },
    rideMovingSeconds: () => {
      // One snapshot read for both, so the phase and the time are one moment.
      const snapshot = controller?.getSnapshot();
      return snapshot?.phase !== undefined && rideInProgress(snapshot.phase)
        ? snapshot.movingSeconds
        : undefined;
    },
    rideElapsedSeconds: () => {
      // The phase and the time from one snapshot, as the moving time's are.
      const snapshot = controller?.getSnapshot();
      return snapshot?.phase !== undefined && rideInProgress(snapshot.phase)
        ? snapshot.elapsedSeconds
        : undefined;
    },
    ridePowerZoneTime: (threshold) => {
      // #2077: the phase from the snapshot, the time from the controller's
      // memo, so both are of one moment and the object is held between reads.
      const snapshot = controller?.getSnapshot();
      return snapshot?.phase !== undefined && rideInProgress(snapshot.phase)
        ? controller?.powerZoneTime?.(threshold)
        : undefined;
    },
    rideRecording: () => {
      // #2349: the phase and the count from one snapshot.
      const snapshot = controller?.getSnapshot();
      return snapshot?.phase !== undefined && rideInProgress(snapshot.phase)
        ? { savable: (snapshot.sampleCount ?? 0) > 0 }
        : undefined;
    },
    saveRideRecording: async () => {
      const phase = controller?.getSnapshot().phase;
      if (controller === undefined || phase === undefined || !rideInProgress(phase)) {
        return;
      }
      // The game's question was the two presses; these are the controller's
      // own two steps, so its guard and its order of release still hold.
      controller.armStop?.();
      await controller.confirmStop?.();
    },
    discardRideRecording: async () => {
      const phase = controller?.getSnapshot().phase;
      if (controller === undefined || phase === undefined || !rideInProgress(phase)) {
        return true;
      }
      controller.armStop?.();
      controller.armDiscard?.();
      return (await controller.confirmDiscard?.()) ?? false;
    },
    rideTotals: () => {
      // #2076: the phase and the totals from one snapshot. The same object
      // until the recording moves on (`controller.ts` §`totalsOf`), which is
      // what lets `useSyncExternalStore` hold it.
      const snapshot = controller?.getSnapshot();
      return snapshot?.phase !== undefined && rideInProgress(snapshot.phase)
        ? snapshot.totals
        : undefined;
    },
  };
}

/**
 * What a rider is told, before a ride, that their trainer WILL do — #503.
 *
 * The sentence that makes the *Ride* press an informed request for
 * resistance: it is on the picker, above the button, before anything is asked
 * of the machine. `undefined` in every state where the hills will not reach the
 * trainer — {@link trainerRoadNotice} says those.
 */
export function trainerRoadPromise(trainer: GameTrainer): string | undefined {
  switch (trainer.kind) {
    case 'ready':
      return 'Your trainer will follow this route’s hills: the gradient is sent to it as you ride.';
    case 'no-control':
      return (
        'Your trainer will follow this route’s hills. Pressing Ride asks it for control, and ' +
        'the gradient is sent to it as you ride.'
      );
    case 'none':
    case 'workout':
    case 'not-controllable':
    case 'no-simulation':
      return undefined;
  }
}

/**
 * When a notice is read: on the picker before the rider presses *Ride*, or
 * once the ride has begun. Only `no-control` differs — see
 * {@link trainerRoadNotice}.
 */
export type RoadNoticeMoment = 'before-ride' | 'riding';

/**
 * What a rider is told about the road their trainer is — or is not — simulating.
 *
 * `undefined` for the two states there is nothing to say about: `ready`, where
 * the gradient is being written and the session reports it, and `none`, where
 * the rider is not on a trainer this client can drive and has not asked to be.
 *
 * ⚠️ **`no-control` says nothing before a ride and says a refusal during one**
 * (#503). Before, the rider's press is what asks — {@link trainerRoadPromise}
 * says so. During, the press has already asked, so a trainer still without
 * control is one that did not grant it. Until #503 this sentence sent the rider
 * to the Ride screen *"before you start"*, which is the detour that issue
 * removed.
 *
 * ⚠️ **Not a "trainer control unavailable" message.** Every sentence here is
 * about the *road*, because that is what the rider is about to be misled about:
 * the screen shows a 6 % climb and the legs feel a flat one, and a notice that
 * said only "no trainer control" would leave them to join those up.
 */
export function trainerRoadNotice(
  trainer: GameTrainer,
  moment: RoadNoticeMoment,
): string | undefined {
  switch (trainer.kind) {
    case 'ready':
    case 'none':
      return undefined;
    case 'workout':
      return (
        'A workout is driving your trainer, so the hills on this route are not being sent to it — ' +
        'two things cannot set the resistance at once. End the workout on the Ride screen to ' +
        'feel the road instead.'
      );
    case 'not-controllable':
      return (
        'Your trainer is paired but cannot be controlled, so the hills on this route will not ' +
        'be felt — the resistance stays wherever the trainer has it.'
      );
    case 'no-simulation':
      return (
        'Your trainer does not offer simulation mode, so the hills on this route cannot be sent ' +
        'to it. The road on screen is real; the resistance under you is not.'
      );
    case 'no-control':
      if (moment === 'before-ride') {
        return undefined;
      }
      // #509: with the reason the controller recorded, where there is one. If
      // another app holds the trainer, "press Ride again" on its own will not
      // help; the reason is what says what to put right first. Bracketed by
      // dashes whatever its own punctuation, and never anything but the string
      // the ride controller already rendered — no error object, no coordinate.
      return (
        'Your trainer did not grant control when you pressed Ride' +
        (trainer.refusal === undefined ? '' : ` — ${trainer.refusal} —`) +
        ', so the hills on this route are not being sent to it. End the ride and press Ride ' +
        'again to ask once more.'
      );
  }
}

/**
 * Decide what the game may say to the trainer the ride screen holds.
 *
 * A pure function of the two things a caller can observe, so every branch above
 * is reachable from a test without a Bluetooth adapter.
 * {@link gameTrainerPortOver} is the one production caller, and `main.tsx`
 * hands it **one** `RideController`
 * — the same controller `readSensors` reads, because a second transport would
 * be a second pairing flow against an OS-wide budget of about three
 * connections.
 *
 * @param snapshot what the ride screen believes about the trainer, or
 * `undefined` where there is no ride controller at all — Safari, Firefox, a
 * page served over plain HTTP.
 * @param control the narrowed control, or `undefined`. Supplied separately
 * because {@link GameTrainer.control} is deliberately absent unless every gate
 * above it passed, and a snapshot cannot carry an object with methods on it.
 * @param workoutRunning whether a workout already owns the control point. See
 * the `workout` member of {@link GameTrainerKind}.
 * @param workoutFinished whether that workout has reached its end — carried
 * as {@link GameTrainer.workoutFinished}, and read only for the audio.
 */
export function gameTrainerFrom(
  snapshot: TrainerFacts | undefined,
  control: GradientTrainer | undefined,
  workoutRunning: boolean,
  workoutFinished = false,
): GameTrainer {
  if (snapshot === undefined || !snapshot.paired) {
    return NO_GAME_TRAINER;
  }
  const kind = trainerKindFrom(snapshot, control, workoutRunning);
  const finished: GameTrainer =
    kind.kind === 'workout' && workoutFinished ? { ...kind, workoutFinished: true } : kind;
  // #509: the reason travels only with the state it explains.
  const found: GameTrainer =
    finished.kind === 'no-control' && snapshot.refusal !== undefined
      ? { ...finished, refusal: snapshot.refusal }
      : finished;
  return snapshot.releaseFault === undefined
    ? found
    : { ...found, releaseFault: snapshot.releaseFault };
}

/** {@link gameTrainerFrom} for a paired trainer, before the release notice is attached. */
function trainerKindFrom(
  snapshot: {
    readonly controllable: boolean;
    readonly canSimulate: boolean;
    readonly hasControl: boolean;
    readonly controlNotAskedFor?: boolean;
  },
  control: GradientTrainer | undefined,
  workoutRunning: boolean,
): GameTrainer {
  // ⚠️ **Before the `control === undefined` test, and that ordering is the
  // whole point.** `ride/controller.ts` §`simulationControl` already returns
  // `undefined` while a workout runs, so without this the very refusal that
  // keeps the rider safe would be reported as *"your trainer cannot be
  // controlled"* — a sentence that is false, and that sends the rider to
  // re-pair a trainer which is working perfectly.
  if (workoutRunning) {
    return { kind: 'workout', control: undefined };
  }
  if (!snapshot.controllable || control === undefined) {
    return { kind: 'not-controllable', control: undefined };
  }
  if (!snapshot.canSimulate) {
    return { kind: 'no-simulation', control: undefined };
  }
  if (!snapshot.hasControl || snapshot.controlNotAskedFor === true) {
    return { kind: 'no-control', control: undefined };
  }
  return { kind: 'ready', control };
}
