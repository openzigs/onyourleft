// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The two effects that connect {@link RideController} to a browser: a clock,
 * and the guard on closing the tab.
 *
 * ## The tick is an interval and not a frame loop
 *
 * The grid is 1 Hz and the recorder's flush schedule is in whole seconds, so
 * sixty ticks a second would be fifty-nine wasted renders and a checkpoint
 * decision made sixty times a second for four hours. `requestAnimationFrame`
 * also stops entirely in a backgrounded tab, which is the one situation where
 * the ride must keep advancing — the athlete has switched to a music app and
 * the recorder still owes them the seconds.
 *
 * ⚠️ **`setInterval` is throttled in a background tab too** (to about once a
 * minute in Chrome), and that is survivable here and would not be for a design
 * that counted ticks: `tick(now)` takes the wall clock, and the recording
 * engine fills the whole interval from it. A controller that incremented a
 * counter per tick would lose the difference silently.
 */

import { useEffect, useSyncExternalStore } from 'react';

import { NO_SCREEN_LOCK, type ScreenLock, type ScreenLockSource } from '../game/hud/wake-lock';
import { rideInProgress, type RideController, type RideSnapshot } from './controller';

/** How often the screen advances its clock. The 1 Hz grid FIT expects. */
export const TICK_INTERVAL_MILLISECONDS = 1000;

/** Re-renders whenever the controller changes. */
export function useRideSnapshot(controller: RideController): RideSnapshot {
  return useSyncExternalStore(
    (onChange) => controller.subscribe(onChange),
    () => controller.getSnapshot(),
    () => controller.getSnapshot(),
  );
}

/**
 * Whether a ride is under way — recording or paused, and in either case not yet
 * finished.
 *
 * A **boolean** rather than the snapshot, so React's own bail-out applies:
 * `RideSession` renders `null` and must not re-render four times a second for
 * four hours to keep doing so.
 *
 * A paused ride counts. It is unsaved in exactly the way a recording one is,
 * and the athlete gets no second chance to say "not yet" once the tab is gone.
 */
export function useRideInProgress(controller: RideController): boolean {
  const read = (): boolean => rideInProgress(controller.getSnapshot().phase);
  return useSyncExternalStore((onChange) => controller.subscribe(onChange), read, read);
}

/** Drive the controller's clock while the component is mounted. */
export function useRideClock(controller: RideController): void {
  useEffect(() => {
    const clockGone = controller.clockStarted();
    const handle = globalThis.setInterval(() => {
      // A rejection here would be an unhandled rejection in a timer callback,
      // where nothing can catch it. `tick` is documented not to throw for a
      // storage failure — that becomes `storageState` — so what is left is a
      // programming error, and it is logged nowhere useful because there is no
      // server to send it to (owner decision D6).
      void controller.tickNow();
    }, TICK_INTERVAL_MILLISECONDS);
    return () => {
      globalThis.clearInterval(handle);
      clockGone();
    };
  }, [controller]);
}

/**
 * Keep the screen on while `active` — #3830: the Ride screen, for a ride from
 * Start until it is saved or discarded, workout or not.
 *
 * Found on the owner's tablet on 2026-12-06: only the trainer game and the
 * side-camera pairing took the wake lock, so the system's screen timeout put
 * the tablet to sleep partway through a ramp test on this screen.
 *
 * ⚠️ **Release is the half that matters** (`game/hud/wake-lock.ts`): the lock
 * is given back when `active` turns false (the ride saved or discarded) and
 * when the screen unmounts (the rider left the Ride screen), and a lock the
 * platform hands over after either is given straight back.
 *
 * Taking it again when the page comes back into view is the source's own
 * (`browserScreenLockSource`, #566's review), as it is for the game.
 */
export function useRideScreenLock(source: ScreenLockSource | undefined, active: boolean): void {
  useEffect(() => {
    if (source === undefined || !active) {
      return undefined;
    }
    let ended = false;
    let lock: ScreenLock = NO_SCREEN_LOCK;
    // `acquire` resolves rather than rejects (`wake-lock.ts`); the catch is for
    // a source that breaks that, and a ride goes on with a screen that dims.
    void source.acquire().then(
      (taken) => {
        if (ended) {
          void taken.release();
          return;
        }
        lock = taken;
      },
      () => undefined,
    );
    return () => {
      ended = true;
      void lock.release();
    };
  }, [source, active]);
}

/**
 * Warn before the tab is closed while a ride is in progress.
 *
 * #49's fifth acceptance criterion. The recorder checkpoints continuously, so
 * closing the tab does not lose the ride — but it does end it, and the athlete
 * gets no second chance to say "not yet" once the tab is gone.
 *
 * ⚠️ **`preventDefault()` is the whole mechanism, and `returnValue` is not.**
 * Setting `event.returnValue` to a string was the old way and browsers now
 * ignore the string entirely; the dialogue is not customisable and its text is
 * the browser's. What still decides whether it appears at all is
 * `preventDefault()` on a cancelable `beforeunload`.
 *
 * ⚠️ **It also requires that the page has been interacted with** — Chrome
 * suppresses the dialogue on a page with no user activation, which is not a
 * problem here because starting a ride is a click.
 */
export function useRecordingGuard(active: boolean): void {
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const guard = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    globalThis.addEventListener('beforeunload', guard);
    return () => {
      globalThis.removeEventListener('beforeunload', guard);
    };
  }, [active]);
}
