// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Devices screen's steering controller block (#1826): pair one, see that
 * it is connected, forget it.
 *
 * Its own heading, beneath the trainer and sensors, so the first Pair button
 * on the screen stays the trainer's (#942) and every control of the sensors'
 * block stays above that block's disclosure. The state is words, never only
 * colour (SC 1.4.1), as `SensorPairing.tsx` §"State is words" says.
 *
 * ⚠️ **The wording is proposed, for the owner to approve in #1826's PR.** The
 * protocol's name is not shown: the screen says "steering controller", which
 * needs no ADR 0009 R3 "works with" line.
 */

import { Gamepad2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useSyncExternalStore, type JSX } from 'react';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';

import { connectionWords, NOT_PAIRED } from './SensorPairing';
import type { SteeringController, SteeringPairingFailure } from './steering-controller';

export const CONTROLLER_HEADING = 'Steering controller';

export const CONTROLLER_WHAT_IT_DOES =
  'Optional. A handlebar controller steers and throws in Delivery. It never changes the trainer’s resistance.';

export const PAIR_CONTROLLER = 'Pair a steering controller';

/** The Forget button's words for a controller that advertised no name. */
export const FORGET_UNNAMED_CONTROLLER = 'Forget controller';

/**
 * The row's state while connected: `<name>: Connected` as a sensor's row says
 * it, and only `Connected` where the controller advertised no name, so the
 * row never repeats its own heading (owner ruling on #2091, 2026-11-03).
 */
export function connectedWords(name: string | undefined): string {
  return rowWords(name, 'connected');
}

/**
 * The row's state while a remembered controller is got back with no chooser
 * (#2672): `<name>: Reconnecting…`, the words a sensor's row uses.
 */
export function reconnectingWords(name: string | undefined): string {
  return rowWords(name, 'reconnecting');
}

function rowWords(name: string | undefined, state: 'connected' | 'reconnecting'): string {
  const words = connectionWords(state);
  return name === undefined ? words : `${name}: ${words}`;
}

/**
 * The advertised name the row shows: none where the controller advertised
 * none, an empty one or one of only whitespace (#2133), which would otherwise
 * read ": Connected" and "Forget ". Any other name is shown as advertised.
 */
function shownName(advertised: string | undefined): string | undefined {
  return advertised === undefined || advertised.trim() === '' ? undefined : advertised;
}

/** The Forget button's words, for a name {@link shownName} has already read. */
function forgetWords(name: string | undefined): string {
  return name === undefined ? FORGET_UNNAMED_CONTROLLER : `Forget ${name}`;
}

export const CONTROLLER_LOOKING =
  'Looking for a controller. Choose it in the list that opens, and press one of its buttons if it is asleep.';

export const CONTROLLER_DROPPED =
  'The controller disconnected, so it is no longer listed. Pair it again to steer with it.';

/** What each failure says. Every one ends with nothing paired, and says so. */
export const CONTROLLER_FAILURE_WORDS: Readonly<Record<SteeringPairingFailure, string>> = {
  'not-chosen': 'No controller was chosen, so nothing was paired.',
  'not-a-controller': 'That device is not a steering controller, so nothing was paired.',
  'no-answer':
    'The controller did not answer in time, so nothing was paired. Press one of its buttons to wake it, then try again.',
  // #3740: `pairing-words.ts` §`servicesNotRead`, said of the controller.
  'services-unread':
    'The controller connected, but Bluetooth could not read what it offers, so nothing was paired. Turn Bluetooth off and on again, then pair it again. If that does not help, turn the controller off and on as well.',
  refused: 'Pairing the controller was refused, so nothing was paired.',
};

/** Stable, so React does not unsubscribe and resubscribe on every render. */
function subscribeTo(controller: SteeringController): (listener: () => void) => () => void {
  return (listener) => controller.subscribe(listener);
}

export function ControllerPairing({
  controller,
}: {
  readonly controller: SteeringController;
}): JSX.Element {
  const subscribe = useMemo(() => subscribeTo(controller), [controller]);
  const state = useSyncExternalStore(subscribe, () => controller.state);
  const button = useRef<HTMLButtonElement>(null);
  // #2672: a remembered controller being got back is listed as a connected
  // one is, with its Forget button, so the rider can stop the tries.
  const listed = state.kind === 'connected' || state.kind === 'reconnecting';
  const wasListed = useRef(listed);
  const pairing = state.kind === 'pairing';
  // Pair and Forget are different buttons, so the one the rider pressed is
  // unmounted and focus falls to <body>. Hand it to the button that replaced
  // it, only when it fell (never taking it from somewhere the rider moved to).
  useEffect(() => {
    if (wasListed.current === listed) return;
    wasListed.current = listed;
    if (document.activeElement === document.body) button.current?.focus();
  }, [listed]);
  return (
    <>
      <h2>{CONTROLLER_HEADING}</h2>
      <p>{CONTROLLER_WHAT_IT_DOES}</p>
      {state.kind === 'failed' ? (
        <StatusMessage tone="warning" label="Pairing" live>
          {CONTROLLER_FAILURE_WORDS[state.reason]}
        </StatusMessage>
      ) : null}
      {state.kind === 'none' && state.dropped ? (
        <StatusMessage tone="warning" label="Disconnected" live>
          {CONTROLLER_DROPPED}
        </StatusMessage>
      ) : null}
      {pairing ? (
        <StatusMessage tone="info" label="Pairing" live>
          {CONTROLLER_LOOKING}
        </StatusMessage>
      ) : null}
      <ul className="oyl-pairing tw:mt-0">
        <li className="oyl-pairing__row tw:bg-surface-raised tw:rounded-card">
          {/* Lucide's artwork, not ours (ADR 0034 D-3), and decoration beside
              the row's heading, which names it (D-4). */}
          <Gamepad2
            className="oyl-pairing__glyph oyl-pairing__icon"
            color="currentColor"
            strokeWidth={1.8}
            aria-hidden="true"
            focusable="false"
          />
          <div className="oyl-pairing__body">
            <h3 className="oyl-pairing__kind">Controller</h3>
            {state.kind === 'connected' || state.kind === 'reconnecting' ? (
              <ul className="oyl-sensor-list">
                <li>
                  <p className="oyl-pairing__state">
                    {state.kind === 'connected'
                      ? connectedWords(shownName(state.name))
                      : reconnectingWords(shownName(state.name))}
                  </p>
                  <Button
                    ref={button}
                    variant="secondary"
                    onClick={() => {
                      controller.forget();
                    }}
                  >
                    {forgetWords(shownName(state.name))}
                  </Button>
                </li>
              </ul>
            ) : (
              <>
                <p className="oyl-pairing__state">
                  {pairing ? connectionWords('connecting') : NOT_PAIRED}
                </p>
                {/* Kept while pairing, so focus is not lost under the rider's
                    press, and busy then: a second press does nothing. */}
                <Button
                  ref={button}
                  variant="secondary"
                  busy={pairing}
                  unavailable={pairing}
                  onClick={() => {
                    void controller.pair();
                  }}
                >
                  {PAIR_CONTROLLER}
                </Button>
              </>
            )}
          </div>
        </li>
      </ul>
    </>
  );
}
