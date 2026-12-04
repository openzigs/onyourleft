// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The HUD's gamepad — #1821, for a Delivery round and, since #1901, a lap
 * race.
 *
 * Nothing drawn: while it is mounted it polls the pads once per animation
 * frame through a {@link GamepadPort}, reads each poll with
 * `delivery/gamepad-input.ts` §`readGamepads`, and hands every throw to the
 * ride's {@link ThrowInputPort} and every lane change to its
 * {@link SteerInputPort}, the ports a key reaches (`ThrowControl.tsx`,
 * `SteerKeys.tsx`). There is no new control for the accessibility gate and
 * no new wording.
 *
 * ## In a lap race, a throw button uses the item (#1901)
 *
 * A lap race has no throws, and its one press is "use the held item"
 * (`lap-race/item-input-port.ts`). So on a ride that hands the HUD an
 * {@link ItemInputPort}, every button `gamepad-input.ts` reads as a throw —
 * a standard pad's A, B and X, and the shell's numbered 2, 3 and 4 — asks
 * to use the item instead, and the lanes are the same d-pad and stick as a
 * round's. Every face button rather than one, because the numbering of a
 * generic pad is its maker's (#1892), and a rider reaching for any of them
 * means the one press the race has. Proposed in #1901's pull request, for the
 * owner. No ride hands the HUD both a throw and an item port: a Delivery
 * round is not a lap race.
 *
 * ⚠️ **It polls only while a pad is there.** The first poll is at mount, and
 * a poll that finds no connected pad schedules no next one; a connect or
 * disconnect wakes it (`gamepad-port.ts` §`onConnectionChange`). A ride with
 * no pad pays for one `getGamepads()` call, not one a frame.
 *
 * ⚠️ **What is held survives a re-render.** The held buttons live in a ref,
 * and the ports are read through refs, so a ride that hands the HUD a new
 * port object on each render neither restarts the polling nor forgets a
 * held button and throws it again.
 *
 * ⚠️ **In the Android shell it also reads the numbered buttons
 * `MainActivity` forwards** (#1858): the platform port is built with
 * `support/capacitor.ts` §`isAndroidShell` (#1755), so a generic pad, whose buttons
 * the WebView drops, can throw as well as steer (`gamepad-port.ts`). In a
 * browser nothing changes.
 *
 * Gamepad input deliberately bypasses the #1432 touch lock, as keys do,
 * under ADR 0059 D-5.
 *
 * Mounted only on a ride that hands the HUD a throw, a steer or an item
 * port: `GameView` hands the first two on a Delivery round (#1816, #1853),
 * and `delivery-wiring.test.tsx` rides one with a pad; a lap race hands the
 * last two (#1906).
 */

import { useEffect, useRef } from 'react';

import { NO_PADS_HELD, readGamepads } from '../delivery/gamepad-input';
import { THROW_INTENTS, type ThrowIntent } from '../delivery/throw-input';
import type { ThrowInputPort } from '../delivery/throw-input-port';
import { isAndroidShell, platformCapacitor } from '../../support/capacitor';
import { navigatorGamepads, type GamepadPort } from '../gamepad-port';
import type { ItemInputPort } from '../lap-race/item-input-port';
import type { SteerInputPort } from '../steer-port';
import type { TurnPress } from '../open-world/junction-choice';
import { NO_TURN_PADS_HELD, readTurnPads } from '../open-world/turn-input';
import {
  NO_PULL_LENGTH_PADS_HELD,
  readPullLengthPads,
  type GroupPullChange,
} from '../group-ride/rider-input';

export interface GamepadIntentsProps {
  readonly throwing?: ThrowInputPort | undefined;
  readonly steering?: SteerInputPort | undefined;
  /** A lap race's item use: a throw button asks for it. @see the module header */
  readonly items?: ItemInputPort | undefined;
  /**
   * An open-world ride's turns — #2898: each turn button that goes down
   * (`turn-input.ts` §`readTurnPads`, ADR 0088 D-3: face buttons 2, 0, 1 and 3
   * for left, straight, right and U-turn, and the shell's numbered 4, 3 and 2)
   * is one press, handed here. Absent, no pad turns.
   */
  readonly turning?: ((press: TurnPress) => void) | undefined;
  /**
   * A group ride's pull length — #3631: each pull-length button that goes
   * down (`group-ride/rider-input.ts` §`readPullLengthPads`: the D-pad's up
   * and down and the two shoulders, and the shell's numbered 5 and 6) is one
   * step, handed here. Absent, no pad changes it.
   */
  readonly pullLength?: ((change: GroupPullChange) => void) | undefined;
  /** The pads to poll. Absent is the platform's, through `window`. */
  readonly pads?: GamepadPort | undefined;
  /**
   * Told `true` the first time a connected pad asks for anything, and `false`
   * when no pad is connected any more — #2514: a pad in use, so the HUD may
   * give its throw buttons' room back to the road.
   */
  readonly onPadInUse?: ((inUse: boolean) => void) | undefined;
  /** Told of every press a pad asks something for — #2600: it brings the hidden ride controls back. */
  readonly onPress?: (() => void) | undefined;
}

const isThrow = (intent: string): intent is ThrowIntent =>
  (THROW_INTENTS as readonly string[]).includes(intent);

/** @see the module header */
export function GamepadIntents(props: GamepadIntentsProps): null {
  const { throwing, steering, items, turning, pullLength, pads, onPadInUse, onPress } = props;
  const held = useRef(NO_PADS_HELD);
  const turnsHeld = useRef(NO_TURN_PADS_HELD);
  const pullsHeld = useRef(NO_PULL_LENGTH_PADS_HELD);
  const pullLengthRef = useRef(pullLength);
  const turningRef = useRef(turning);
  const throwingRef = useRef(throwing);
  const steeringRef = useRef(steering);
  const itemsRef = useRef(items);
  const padsRef = useRef(pads);
  const inUseRef = useRef(onPadInUse);
  const pressRef = useRef(onPress);
  useEffect(() => {
    pressRef.current = onPress;
    throwingRef.current = throwing;
    steeringRef.current = steering;
    itemsRef.current = items;
    turningRef.current = turning;
    pullLengthRef.current = pullLength;
    padsRef.current = pads;
    inUseRef.current = onPadInUse;
  });
  useEffect(() => {
    const platform = navigatorGamepads(window, isAndroidShell(platformCapacitor()));
    let frame: number | undefined;
    let inUse = false;
    const poll = (): void => {
      frame = undefined;
      const now = (padsRef.current ?? platform).pads();
      const read = readGamepads(held.current, now);
      held.current = read.state;
      // #2898: the turn buttons, read beside the round's, each press once.
      const turns = readTurnPads(turnsHeld.current, now);
      turnsHeld.current = turns.state;
      // #3631: a group ride's pull length, read beside them, each press one step.
      const pulls = readPullLengthPads(pullsHeld.current, now);
      pullsHeld.current = pulls.state;
      const lengths = pullLengthRef.current === undefined ? [] : pulls.changes;
      const pressed = read.intents.length > 0 || turns.presses.length > 0 || lengths.length > 0;
      if (pressed) pressRef.current?.();
      for (const turn of turns.presses) turningRef.current?.(turn);
      for (const change of lengths) pullLengthRef.current?.(change);
      for (const intent of read.intents) {
        if (isThrow(intent)) {
          throwingRef.current?.throwParcel(intent);
          itemsRef.current?.useItem();
        } else steeringRef.current?.steer(intent);
      }
      const connected = now.some((pad) => pad?.connected === true);
      // #2514: in use from its first press, until no pad is connected.
      if (inUse !== (connected && (inUse || pressed))) {
        inUse = !inUse;
        inUseRef.current?.(inUse);
      }
      if (connected) frame = window.requestAnimationFrame(poll);
    };
    const wake = (): void => {
      if (frame === undefined) frame = window.requestAnimationFrame(poll);
    };
    wake();
    const stop = (padsRef.current ?? platform).onConnectionChange(wake);
    return () => {
      stop();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
