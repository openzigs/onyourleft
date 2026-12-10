// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * "Make a route from this ride" on a ride's own page — #2741.
 *
 * One button, and what came of pressing it. `route-from-ride.ts` does the
 * work; this draws it. Drawn only for a ride with a GPS track (the page's
 * `Route` block), because a ride without one has no line to make a route of.
 *
 * The result says the route is private and links to it on the Routes screen.
 * A ride that starts or ends inside a privacy zone saves its route anyway and
 * says, in the sentence `routes/share.ts` gives a route that cannot be shared
 * as itself, what a shared copy would lose.
 */

import { useState, type JSX } from 'react';

import { unixSeconds } from '@onyourleft/domain';
import type { ActivityId, RouteId, RouteRecord } from '@onyourleft/store';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import { hrefForSelection, routeById } from '../shell/routes';

import { routeFromRide } from './route-from-ride';
import type { DetailPort } from './store-port';

export const ROUTE_FROM_RIDE_LABEL = 'Make a route from this ride';

/** What the button does, said before it is pressed. */
export const ROUTE_FROM_RIDE_SENTENCE =
  'Saves this ride’s line as a new private route. The ride itself is not changed.';

/** The sentence after a save, before the route's name. */
export function routeFromRideSavedText(name: string): string {
  return `Saved as a private route: ${name}.`;
}

export function RouteFromRideSection({
  port,
  activityId,
  now = () => Date.now() / 1000,
}: {
  readonly port: DetailPort;
  readonly activityId: ActivityId;
  /** The clock, in seconds. A test passes its own; the page passes nothing. */
  readonly now?: () => number;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<
    { readonly record: RouteRecord; readonly warnings: readonly string[] } | undefined
  >(undefined);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);

  const make = async (): Promise<void> => {
    // One save at a time: a second press while one is in flight is ignored.
    if (busy) return;
    setBusy(true);
    setRefusal(undefined);
    const at = now();
    const outcome = await routeFromRide({
      store: port.store,
      owner: port.athleteId,
      rideId: activityId,
      routeId: `route-${String(Math.round(at * 1000))}` as RouteId,
      now: unixSeconds(Math.floor(at)),
    });
    setBusy(false);
    if (outcome.status === 'refused') {
      setSaved(undefined);
      setRefusal(outcome.message);
      return;
    }
    setSaved({ record: outcome.record, warnings: outcome.warnings });
  };

  return (
    <>
      <p className="oyl-muted">{ROUTE_FROM_RIDE_SENTENCE}</p>
      <p>
        <Button
          variant="secondary"
          busy={busy}
          onClick={() => {
            void make();
          }}
        >
          {ROUTE_FROM_RIDE_LABEL}
        </Button>
      </p>
      {saved === undefined ? null : (
        <StatusMessage tone="success" live>
          {routeFromRideSavedText(saved.record.name)}{' '}
          <a href={hrefForSelection(routeById('routes'), saved.record.id)}>Open it in Routes</a>
        </StatusMessage>
      )}
      {saved?.warnings.map((warning) => (
        <StatusMessage key={warning} tone="warning">
          {warning}
        </StatusMessage>
      ))}
      {refusal === undefined ? null : (
        <StatusMessage tone="danger" live>
          {refusal}
        </StatusMessage>
      )}
    </>
  );
}
