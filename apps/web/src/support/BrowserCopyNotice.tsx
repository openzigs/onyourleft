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
 * - **where the rides are**. Nothing has a copy but this browser and, for a
 *   rider who has one, the instance they sync to; and "clear browsing data" is
 *   a thing people do.
 *
 * ⚠️ **Draft wording for the owner**, all of it.
 */

import { useEffect, useState, type JSX } from 'react';

import { StatusMessage } from '../design/StatusMessage';
import type { InstancePort } from '../instance/instance-port';
import { latePortsArrived } from '../shell/lazy-view';
import { hrefFor, hrefForFileJob, routeById } from '../shell/routes';
import { useInstanceKnown, type InstanceKnown } from '../views/where-rides-are';

import { StoreLinks } from './store-links';

export const NO_TRAINER_LABEL = 'This browser cannot connect to a trainer';

/** What to do about it. Why it is so is on Devices, which the notice links. */
export const NO_TRAINER_INSTEAD =
  'To ride, open this page in Chrome or Edge on a computer, or use the app.';

export const NO_TRAINER_STILL_WORKS =
  'Here you can still plan routes, build workouts, preview a ride without a trainer, and read, ' +
  'import and export your rides.';

/**
 * Where the rides are, by whether this browser has an instance
 * (`views/where-rides-are.ts` §`InstanceKnown`). `none` says what happens to a
 * ride now and not that nothing else has one: a rider who synced and then
 * disconnected is `none` too. `unknown` claims neither way.
 */
export const RIDES_IN_THIS_BROWSER: Readonly<Record<InstanceKnown, string>> = {
  none:
    'Rides you record here are kept in this browser, on this device. They are not copied to any ' +
    'other browser, and clearing this browser’s browsing data deletes them.',
  connected:
    'Rides you record here are kept in this browser, on this device, and a ride you sync is also ' +
    'kept on your instance. Clearing this browser’s browsing data deletes them from this browser.',
  unknown:
    'Rides you record here are kept in this browser, on this device. Clearing this browser’s ' +
    'browsing data deletes them from this browser.',
};

/** Shown where the browser has no Bluetooth for a page: Home's first line. */
export function NoTrainerNotice(): JSX.Element {
  return (
    <StatusMessage tone="warning" label={NO_TRAINER_LABEL}>
      {NO_TRAINER_INSTEAD} <StoreLinks /> {NO_TRAINER_STILL_WORKS}{' '}
      <a href={hrefFor(routeById('devices'))}>More about Bluetooth in this browser</a>.
    </StatusMessage>
  );
}

/**
 * {@link InstanceKnown} for a port that may still be a stand-in. ⚠️ Home is
 * drawn before the code that builds the port has arrived, and reading it then
 * throws (`shell/late-slot.ts`), which would leave no page at all.
 */
function useInstanceKnownLate(instance: InstancePort | undefined): InstanceKnown {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    let live = true;
    latePortsArrived().then(
      () => {
        if (live) setArrived(true);
      },
      // Deliberate: it did not come, so the notice goes on claiming neither way.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const known = useInstanceKnown(arrived ? instance : undefined);
  return instance !== undefined && !arrived ? 'unknown' : known;
}

/** Where the rides are, and the way to a copy of them: Home's last line. */
export function RidesInThisBrowser(props: {
  readonly instance: InstancePort | undefined;
}): JSX.Element {
  const instanceKnown = useInstanceKnownLate(props.instance);
  return (
    <StatusMessage tone="info" label="Your rides" kept>
      {RIDES_IN_THIS_BROWSER[instanceKnown]}{' '}
      <a href={hrefForFileJob('everything')}>Take everything with you</a> saves a copy as a file.
    </StatusMessage>
  );
}
