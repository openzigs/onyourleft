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
 * Android and the browser offer everything, as before — except **the copy that
 * opens in a browser** (#5059, ADR 0123 D-7), which offers no instance. It is
 * offered no encrypted feature (ADR 0047 D-11), and a server that holds keys
 * signs nobody in without one, so every feature of one would be refused after
 * the rider had typed its address. It keeps the side camera, which needs none.
 *
 * ## Where it is decided
 *
 * Here, from the shell kind `main.tsx` reads from Capacitor
 * (`support/capacitor.ts` §`shellKind`) and the channel the build was made for. `AppShell` drops every port of a
 * feature that is not offered before any view sees it, takes the feature's
 * routes out of the navigation and the More menu, and answers a hidden route
 * opened directly with {@link notOfferedText}. A view that would
 * otherwise point at a hidden feature with no port to drop — a link, a card,
 * a sentence — reads {@link useOffered}.
 *
 * ⚠️ **It hides; it does not remove.** The code ships in the bundle, as on
 * Android. Each feature comes back on iOS when its issue lands, by taking it
 * out of {@link offeredOn}'s iOS answer.
 */

import { createContext, useContext } from 'react';

import type { ShellKind } from '../support/capacitor';
import { inBrowserCopy } from '../support/release-channel';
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

/** The copy that opens in a browser (#5059): no instance, and the side camera kept. */
export const BROWSER_COPY_OFFERED: Offered = { sideCamera: true, instance: false };

/**
 * What this build offers, under the shell kind `main.tsx` read. `undefined` is
 * a browser, and only the build knows whether that is the copy at our address.
 */
export function offeredOn(kind: ShellKind | undefined): Offered {
  if (inBrowserCopy()) return BROWSER_COPY_OFFERED;
  return kind === 'ios' ? IOS_OFFERED : EVERYTHING_OFFERED;
}

/** Which feature each route belongs to, for the routes that belong to one. */
const ROUTE_FEATURE: Partial<Record<RouteId, keyof Offered>> = {
  camera: 'sideCamera',
  'side-camera': 'sideCamera',
  instance: 'instance',
  moderation: 'instance',
  operate: 'instance',
  // #5132: a planned ride is on an instance, so neither shows where none is offered.
  upcoming: 'instance',
  'upcoming-event': 'instance',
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

/**
 * Why the copy that opens in a browser has no server — #5059: said on About,
 * and by a hidden route's address. ⚠️ Draft wording for the owner.
 */
export const NO_SERVER_IN_BROWSER_COPY_TEXT =
  'This copy in a browser cannot connect to a server, so riding with other people is not offered here.';

/** What a hidden route says in this build. */
export function notOfferedText(): string {
  return inBrowserCopy() ? NO_SERVER_IN_BROWSER_COPY_TEXT : NOT_ON_IOS_YET_TEXT;
}

/** What `AppShell` offers the views under it. Everything, outside the shell. */
export const OfferedContext = createContext<Offered>(EVERYTHING_OFFERED);

/** What this platform offers, for a view that would otherwise point at a hidden feature. */
export function useOffered(): Offered {
  return useContext(OfferedContext);
}
