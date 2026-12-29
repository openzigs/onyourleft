// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the copy that opens in a browser tells a rider first** — #5059, ADR
 * 0123 D-7. Two notices on Home, in that copy alone (`release-channel.ts`
 * §`'web'`): the apps, the demo and an instance's own page never show them.
 *
 * A rider who installs an app knows what they have. One who follows a link has
 * a page, and two things about it are not what a page usually is:
 *
 * - **whether it can reach a trainer at all**, before they walk to the bike.
 *   Devices has said it since #48; somebody who never opens Devices does not
 *   read it there;
 * - **where the rides are**. Nothing here has a copy but this browser, and
 *   "clear browsing data" is a thing people do.
 *
 * ⚠️ **Draft wording for the owner**, all of it.
 */

import type { JSX } from 'react';

import { StatusMessage } from '../design/StatusMessage';
import { hrefFor, hrefForFileJob, routeById } from '../shell/routes';

import { StoreLinks } from './store-links';

export const NO_TRAINER_LABEL = 'This browser cannot connect to a trainer';

/** What to do about it. Why it is so is on Devices, which the notice links. */
export const NO_TRAINER_INSTEAD =
  'To ride, open this page in Chrome or Edge on a computer, or use the app.';

export const NO_TRAINER_STILL_WORKS =
  'Here you can still plan routes, build workouts, preview a ride without a trainer, and read, ' +
  'import and export your rides.';

/**
 * One sentence, whether or not an instance is connected: this copy cannot sync
 * a ride. `instance/instance-pin.ts` §`sealedBuildOffered` refuses every page
 * loaded from a website (ADR 0047 D-11), and sync asks it first.
 */
export const RIDES_IN_THIS_BROWSER =
  'Rides you record here are kept in this browser, on this device. They are not copied to any ' +
  'other browser, and clearing this browser’s browsing data deletes them.';

/** Shown where the browser has no Bluetooth for a page: Home's first line. */
export function NoTrainerNotice(): JSX.Element {
  return (
    <StatusMessage tone="warning" label={NO_TRAINER_LABEL}>
      {NO_TRAINER_INSTEAD} <StoreLinks /> {NO_TRAINER_STILL_WORKS}{' '}
      <a href={hrefFor(routeById('devices'))}>More about Bluetooth in this browser</a>.
    </StatusMessage>
  );
}

/** Where the rides are, and the way to a copy of them: Home's last line. */
export function RidesInThisBrowser(): JSX.Element {
  return (
    <StatusMessage tone="info" label="Your rides" kept>
      {RIDES_IN_THIS_BROWSER} <a href={hrefForFileJob('everything')}>Take everything with you</a>{' '}
      saves a copy as a file.
    </StatusMessage>
  );
}
