// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Trainer control only while the iOS app is on screen — #1764, the owner's
 * ruling D-15 on #15 (2026-10-27): *"trainer control (ERG) runs only while the
 * app is in the foreground"*, widened by #1764's revision block to every sim
 * grade and draft change, because a bot's or the AI pacer's draft (ADR 0066,
 * ADR 0082) reaches the trainer through the same gradient.
 *
 * ## What it does
 *
 * {@link foregroundOnlyTrainer} wraps an {@link OpenTrainer}, so every client
 * the ride controller opens is this one. While the app is not in the
 * foreground, the three setpoint writes — `setTargetPower`,
 * `setSimulationParameters` and `setTargetResistance` — reach nothing: each
 * rejects with a {@link TargetHeldBack} of hold `'in-background'`, and no byte
 * is written to the control point. Every writer in the client already treats
 * a held-back write as "not landed": the workout player asks again on its next
 * tick (`packages/domain/src/workout/player.ts` §`writeFailed`), the game asks
 * for the road it is on with every frame. So **on return the next write is the
 * one that describes the ride then**: the current step's target, once, bounded
 * by `setTargetPower` as every setpoint is. Nothing held is replayed, because
 * nothing is held: this module keeps no queue on purpose. A burst of the steps
 * that went by, on a trainer under a pedalling rider, is the worse failure the
 * issue names.
 *
 * ⚠️ **A release is never held**, as `held-back.ts` says of every hold:
 * `letGo`, `stop`, `start`, `reset`, `requestControl` and the rest pass
 * through, and so does a target at or below the trainer's power floor: that is
 * a release's #2348 step-down, written before the Stop. So does
 * `RELEASE_FLAT_ROAD`, the release's ease after a gradient — and only that
 * flat road: a workout's free stretch (`FLAT_ROAD`) is held like any other
 * setpoint (owner, 2026-12-15). The steps a release takes up from a descent
 * are held too, and it then ends with that one flat road and its Stop. A Stop
 * sent from the background lets resistance go; holding it would keep the rider
 * on the last target.
 *
 * ⚠️ **What the trainer does meanwhile is hold its last target**, and that is
 * the trade D-15 makes: a stalled rider gets no relief written from the
 * background either. Not unsafe in itself (#1764's description), and it is why
 * the rider is told on return (`workout/session.ts` §`MISSED_IN_BACKGROUND`).
 *
 * ## Where "foreground" comes from
 *
 * {@link documentInForeground}: the page's `visibilityState`. Spike 0044
 * (`docs/spikes/0044-…`, §2.1 and §5) took its `T_lock` and `T_unlock` from
 * exactly these `visibility` rows in the iOS web view, two hours locked, so
 * the signal is measured on the platform rather than assumed; it needs no
 * plugin and no dependency. It is read at the moment of each write, not
 * subscribed to: a write is either sent now or held now.
 *
 * Android is untouched: `main.tsx` wraps only in the iOS app
 * ({@link trainerForShell}), where Android's foreground service keeps the ride
 * driving the trainer with the screen off.
 */

import type { ShellKind } from '../support/capacitor';
import { RELEASE_FLAT_ROAD } from '../workout/session';

import { TargetHeldBack } from './held-back';
import type { OpenTrainer } from './trainer';

/** Why a setpoint was not sent. The controller's sentence, not the rider's. */
const HELD_IN_BACKGROUND = 'the app is in the background, where it sends no trainer target';

/**
 * {@link OpenTrainer} whose clients send no setpoint while `inForeground`
 * answers `false`.
 *
 * The client handed out is a new object over the opened one, and it is the
 * only one the controller ever sees — so its identity checks
 * (`ride/controller.ts` compares clients by reference) see one client.
 */
export function foregroundOnlyTrainer(open: OpenTrainer, inForeground: () => boolean): OpenTrainer {
  return async (id, options) => {
    const attachment = await open(id, options);
    const connection = attachment.connection;
    if (connection === undefined) {
      return attachment;
    }
    const control = connection.control;
    const floor = connection.powerRange.minimum;
    const held = (): Promise<never> =>
      Promise.reject(new TargetHeldBack('in-background', HELD_IN_BACKGROUND));
    return {
      ...attachment,
      connection: {
        ...connection,
        control: {
          // A closure-built client (`createTrainerControl` returns an object
          // literal), so its methods are its own and spread intact.
          ...control,
          // A write at or below the trainer's floor is a release's step-down
          // (#2348): it eases the trainer off before the Stop, so it is a
          // release and goes through from the background too.
          setTargetPower: async (target, procedure) =>
            inForeground() || target <= floor ? control.setTargetPower(target, procedure) : held(),
          // …and so is a release's flat road, `RELEASE_FLAT_ROAD`, matched by
          // identity: no game gradient, and no workout's free stretch (its
          // `FLAT_ROAD` is held as before, D-15), can pass as it.
          setSimulationParameters: async (parameters, procedure) =>
            inForeground() || parameters === RELEASE_FLAT_ROAD
              ? control.setSimulationParameters(parameters, procedure)
              : held(),
          setTargetResistance: async (level) =>
            inForeground() ? control.setTargetResistance(level) : held(),
        },
      },
    };
  };
}

/** The page is on screen. @see the module header for why this is the signal. */
export function documentInForeground(
  page: Pick<Document, 'visibilityState'> | undefined,
): () => boolean {
  return () => page === undefined || page.visibilityState === 'visible';
}

/**
 * The shell's {@link OpenTrainer}: held to the foreground in the iOS app, and
 * unchanged in Android's — #1764's fourth criterion.
 */
export function trainerForShell(
  open: OpenTrainer,
  kind: ShellKind,
  inForeground: () => boolean,
): OpenTrainer {
  return kind === 'ios' ? foregroundOnlyTrainer(open, inForeground) : open;
}
