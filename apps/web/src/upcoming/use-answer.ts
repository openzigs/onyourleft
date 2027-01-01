// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * An answer of the instance's, asked for when a screen opens and asked again
 * while it shows — #5132, ADR 0128 D-2.6 and D-3.7.
 *
 * It is held in the screen's own memory and goes with the screen: nothing is
 * written on the device. It is read again after {@link EVENTS_STAND_MS}, and
 * when a rider comes back to a page that was hidden, since a clock that only
 * runs forward may stand still while a tablet sleeps. A hidden page asks
 * nothing.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { EVENTS_STAND_MS } from '../instance/events-port';

/** How often a screen's times are drawn again: a minute's wait is never shown a minute late. */
const TICK_MS = 5_000;

export interface Asked<T> {
  /** `undefined` while the first answer is on its way. */
  readonly answer: T | undefined;
  /** Ask again at a press: the screen says it is asking. */
  readonly again: () => void;
}

/**
 * `ask`'s answer. ⚠️ `ask` must be the same function from one render to the
 * next, or every render asks. An answer that comes after the screen has gone,
 * or after a later question's, is dropped.
 */
export function useAnswer<T extends { readonly kind: string; readonly reason?: unknown }>(
  ask: () => Promise<T>,
  everyMs: number = EVENTS_STAND_MS,
): Asked<T> {
  const [answer, setAnswer] = useState<T | undefined>(undefined);
  const latest = useRef(0);
  const [, draw] = useState(0);

  const read = useCallback((): void => {
    latest.current += 1;
    const mine = latest.current;
    void ask().then((next) => {
      if (mine !== latest.current) return;
      // A server that will not be asked again so soon has taken nothing back.
      // Any other refusal has: a sign-in that ended is shown no list.
      setAnswer((held) => (held !== undefined && next.reason === 'rate-limited' ? held : next));
    });
  }, [ask]);

  useEffect(() => {
    read();
    return () => {
      latest.current += 1;
    };
  }, [read]);

  useEffect(() => {
    const whileShown = (act: () => void) => (): void => {
      if (document.visibilityState === 'visible') act();
    };
    const reading = setInterval(whileShown(read), everyMs);
    const ticking = setInterval(
      whileShown(() => {
        draw((count) => count + 1);
      }),
      TICK_MS,
    );
    const back = whileShown(read);
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(reading);
      clearInterval(ticking);
      document.removeEventListener('visibilitychange', back);
    };
  }, [read, everyMs]);

  const again = useCallback((): void => {
    setAnswer(undefined);
    read();
  }, [read]);
  return { answer, again };
}
