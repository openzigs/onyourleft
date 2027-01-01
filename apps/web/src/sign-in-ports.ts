// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The sign-in this device keeps, and the two ports `main.tsx` builds over it
 * that go round the shell: the ride controller's re-plans and the route
 * planner's roads. `shell/offered.ts` drops what a view is handed, so neither
 * would be hidden by it. Here, and not in `main.tsx`, so that a test can start
 * from a store that already holds a sign-in (#5059).
 */

import type { SigningKey } from '@onyourleft/domain';
import type { ActivityStore, AthleteId } from '@onyourleft/store';

import type { LoadedFrom } from './instance/instance-pin';
import { heldInstanceSession, heldSealedSession, instanceEraser } from './instance/instance-port';
import { createRoutingPort, type RoutingPort } from './instance/routing-port';
import { jobSessionOf } from './ride-analysis/instance-job';
import { inBrowserCopy } from './support/release-channel';
import { createReplanPort, type ReplanPort } from './workout/replan-port';

/** What both are built over. */
export interface SignInParts {
  /** The tab's one store. */
  readonly store: () => ActivityStore;
  readonly athleteId: AthleteId;
  /** Where this copy of the app was loaded from (#1192, ADR 0047 D-11). */
  readonly loadedFrom: LoadedFrom;
  readonly signingKey: () => Promise<SigningKey>;
}

/**
 * Where a sign-in to an instance is kept. `undefined` where there is no
 * `localStorage`, and in the copy that opens in a browser: that offers no
 * instance (ADR 0123 D-7), so a sign-in its address already holds builds
 * nothing. ⚠️ *Erase everything* removes it there all the same ({@link signInEraser}).
 */
export function signInStorage(): Storage | undefined {
  return typeof localStorage === 'undefined' || inBrowserCopy() ? undefined : localStorage;
}

/**
 * What *Erase everything* asks and forgets of the sign-in. ⚠️ Over
 * `localStorage` itself and not {@link signInStorage}: the copy that opens in a
 * browser offers no instance, and a sign-in its address holds is still this
 * rider's to remove (#5097).
 */
export function signInEraser(): ReturnType<typeof instanceEraser> {
  return instanceEraser(typeof localStorage === 'undefined' ? undefined : localStorage);
}

/**
 * Re-plans during the ride (#1244, ADR 0048 D-10): the ONE production place
 * the port is built, so `check:wiring` reports `createReplanPort` if this
 * goes. Over the sealed session the Connect screen keeps (#1192) and the one
 * instance module (ADR 0036 D-3 (a)): the re-plan routes are sealed-only, so
 * a device with no sealed session sends nothing.
 *
 * `undefined` where there is no `localStorage` or no WebCrypto, as the
 * Connect screen's port. A rider there rides the workout they loaded.
 */
export function deviceReplanPort(parts: SignInParts): ReplanPort | undefined {
  const storage = signInStorage();
  if (storage === undefined || globalThis.crypto?.subtle === undefined) return undefined;
  const sealed = heldSealedSession({
    storage,
    loadedFrom: parts.loadedFrom,
    signingKey: parts.signingKey,
  });
  return createReplanPort({
    store: parts.store(),
    athleteId: parts.athleteId,
    connected: () => heldInstanceSession(storage) !== undefined,
    session: async () => jobSessionOf(await sealed()),
  });
}

/**
 * The route planner's roads (#2008): the ONE production place a routing port
 * is built, so `check:wiring` reports `createRoutingPort` if this goes. Over
 * the sealed session the Connect screen keeps, through the one instance
 * module (ADR 0036 D-3 (a)), and only when this device is connected to an
 * instance it can seal to: with none, the planner is handed no provider and
 * draws straight lines, sending nothing. Read when the shell is drawn, so a
 * rider who connects an instance has roads the next time the app starts.
 */
export function deviceRoutingPort(parts: SignInParts): RoutingPort | undefined {
  const storage = signInStorage();
  if (storage === undefined || globalThis.crypto?.subtle === undefined) return undefined;
  const port = createRoutingPort({
    storage,
    loadedFrom: parts.loadedFrom,
    signingKey: parts.signingKey,
    // A waypoint inside one of this device's zones is never sent.
    zones: () => parts.store().listPrivacyZones(parts.athleteId),
  });
  return port.offered() ? port : undefined;
}
