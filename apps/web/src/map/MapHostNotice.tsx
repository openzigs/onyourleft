// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the rider is told when the map host refuses — #5060, ADR 0124 D-4.
 *
 * One sentence, once each time the app is started, wherever the rider is: over
 * a menu ({@link MapHostNotice}, in the shell) or on a ride's HUD
 * ({@link useRideMapNotice}). `map-host.ts` §`claim` holds it to one of them.
 */

import { useEffect, useState, useSyncExternalStore, type JSX } from 'react';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import type { MapHostNotice as Notice } from './map-host';

/** The leading word of both. */
export const MAP_NOTICE_LABEL = 'Map';

/** Off a ride: every screen with a map, a route or a ride to choose on it. */
export const MAP_NOTICE_TEXT =
  'The map isn’t available right now, so streets and scenery may be missing. You can still ride, and the app will try again later.';

/** On a ride. */
export const RIDE_MAP_NOTICE_TEXT =
  'The map isn’t available right now, so new streets and scenery won’t load. Your ride carries on, and the app will try again later.';

/** The shell's: stands until the rider has read it. */
export function MapHostNotice({ notice }: { readonly notice: Notice }): JSX.Element | null {
  const state = useSyncExternalStore(notice.subscribe, notice.state, notice.state);
  useEffect(() => {
    notice.claim('shell');
  }, [notice, state]);
  if (state !== 'due' && state !== 'shell') return null;
  return (
    <section className="oyl-update" aria-label={MAP_NOTICE_LABEL}>
      <StatusMessage tone="info" label={MAP_NOTICE_LABEL} live>
        {MAP_NOTICE_TEXT}
      </StatusMessage>
      <p className="oyl-update__actions">
        <Button variant="secondary" onClick={notice.dismiss}>
          OK
        </Button>
      </p>
    </section>
  );
}

const NEVER: Pick<Notice, 'state' | 'subscribe'> = {
  state: () => 'none',
  subscribe: () => () => undefined,
};

/**
 * Whether a ride's HUD shows {@link RIDE_MAP_NOTICE_TEXT} now: for `seconds` of
 * ride from when it was first due, on the HUD's own rule for a fact about the
 * picture. `say` is the HUD's one live region, told once.
 */
export function useRideMapNotice(
  notice: Notice | undefined,
  ride: { readonly riding: boolean; readonly elapsed: number; readonly seconds: number },
  say: (text: string) => void,
): boolean {
  const { riding, elapsed, seconds } = ride;
  const { subscribe, state: read } = notice ?? NEVER;
  const state = useSyncExternalStore(subscribe, read, read);
  const [from, setFrom] = useState(0);
  const over = !riding || elapsed - from >= seconds;
  useEffect(() => {
    if (notice === undefined) return;
    if (state === 'due' && riding) {
      setFrom(elapsed);
      notice.claim('ride');
      say(RIDE_MAP_NOTICE_TEXT);
    } else if (state === 'ride' && over) {
      notice.dismiss();
    }
  }, [notice, state, riding, elapsed, over, say]);
  return state === 'ride' && !over;
}
