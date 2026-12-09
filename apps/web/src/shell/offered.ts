// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What this platform offers a rider — the first App Store submission (#1780),
 * by the owner's ruling of 2026-12-01 on #15.
 *
 * Two features do not work in the iOS app yet, and on iOS they are **hidden**,
 * so that App Review cannot reach them, rather than offered and broken:
 *
 * - **the side camera** (#1769, #1770, #1771), and with it the picture sent
 *   to the rider's own computer (#1774): the Camera screen, the side-camera
 *   screen, a ride's snapshots, and the camera's line on the Ride screen;
 * - **an instance** (#1772, #1773): signing in, rooms, sync, leaderboards,
 *   Moderation and Operate, and AI analysis, which runs only on the rider's
 *   instance (ADR 0046 D-1) and so goes with it: the write-up, AI bots, and
 *   the three Settings cards whose words only the analysis reads.
 *
 * Android and the browser offer everything, as before.
 *
 * ## Where it is decided
 *
 * Here, from the shell kind `main.tsx` reads from Capacitor
 * (`support/capacitor.ts` §`shellKind`). `AppShell` drops every port of a
 * feature that is not offered before any view sees it, takes the feature's
 * routes out of the navigation and the More menu, and answers a hidden route
 * opened directly with {@link NOT_ON_IOS_YET_TEXT}. A view that would
 * otherwise point at a hidden feature with no port to drop — a link, a card,
 * a sentence — reads {@link useOffered}.
 *
 * ⚠️ **It hides; it does not remove.** The code ships in the bundle, as on
 * Android. Each feature comes back on iOS when its issue lands, by taking it
 * out of {@link offeredOn}'s iOS answer.
 */

import { createContext, useContext } from 'react';

import type { ShellKind } from '../support/capacitor';
import type { RouteId } from './routes';

/** The features a platform may lack. */
export interface Offered {
  /** The side camera, and the camera's picture to the rider's own computer. */
  readonly sideCamera: boolean;
  /** An instance, and everything that needs one: rooms, sync, AI analysis. */
  readonly instance: boolean;
}

/** Android and the browser: everything. */
export const EVERYTHING_OFFERED: Offered = { sideCamera: true, instance: true };

/** The iOS app, for the first App Store submission (#1780). */
export const IOS_OFFERED: Offered = { sideCamera: false, instance: false };

/** What the shell kind `main.tsx` read offers. `undefined` is a browser. */
export function offeredOn(kind: ShellKind | undefined): Offered {
  return kind === 'ios' ? IOS_OFFERED : EVERYTHING_OFFERED;
}

/** Which feature each route belongs to, for the routes that belong to one. */
const ROUTE_FEATURE: Partial<Record<RouteId, keyof Offered>> = {
  camera: 'sideCamera',
  'side-camera': 'sideCamera',
  instance: 'instance',
  moderation: 'instance',
  operate: 'instance',
};

/** Whether a route is offered: every route but a hidden feature's. */
export function routeOffered(id: RouteId, offered: Offered): boolean {
  const feature = ROUTE_FEATURE[id];
  return feature === undefined || offered[feature];
}

/**
 * What a hidden route says when it is opened directly — by an address, since
 * nothing in the app links to it. ⚠️ Draft wording for the owner.
 */
export const NOT_ON_IOS_YET_TEXT =
  'This is not in the iOS app yet. It is coming in a later version.';

/** What `AppShell` offers the views under it. Everything, outside the shell. */
export const OfferedContext = createContext<Offered>(EVERYTHING_OFFERED);

/** What this platform offers, for a view that would otherwise point at a hidden feature. */
export function useOffered(): Offered {
  return useContext(OfferedContext);
}
