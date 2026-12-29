// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → You → Your bicycle — #5046: which of the road bike's three paint
 * schemes the rider's own bicycle has in the realistic world. The kit colour's
 * panel (`YouGroup.tsx` §`KitPanel`) is the pattern: chips over native radios
 * in a `fieldset`, saved on change, and absent where there is no store.
 */

import { useState, type JSX } from 'react';

import { BICYCLE_PAINTS, parseBicyclePaint, type BicyclePaint } from '@onyourleft/store';

import type { AthleteBicyclePaintPort } from '../../athlete/bicycle-paint-port';
import { SectionHeading } from '../../design/SectionHelp';
import { StatusMessage } from '../../design/StatusMessage';
import { AERO_BIKE_PAINT, paintCss } from '../../game/aero-bike';
import { type PanelMessage } from './shared';

/**
 * Every word this section says. ⚠️ **Draft wording, waiting for the
 * maintainer's approval** (#5046), and all of it here so that it is one place
 * to change.
 */
export const BICYCLE_WORDS = {
  heading: 'Your bicycle',
  /** #5046: what the setting changes, on the screen and not behind the ⓘ. */
  realisticOnly:
    'This changes your bicycle in the realistic world only. In the standard world it stays the same.',
  legend: 'What paint does your bicycle have?',
  names: {
    'green-white': 'Green and white',
    'black-green': 'Carbon black',
    'white-green': 'White',
  } satisfies Record<BicyclePaint, string>,
  /** Why other bicycles on the screen change with it, and that nobody is told. */
  others:
    'Other riders in a room have the same paint as you on your screen, and their own kit. The pacer’s bicycle stays orange and your own best’s stays grey-blue. Your choice is not sent to other riders.',
  kept: 'It is kept with your rides and goes with them when you take everything with you.',
  saved: 'Saved. Your bicycle has this paint from your next ride in the realistic world.',
  noStore:
    'This browser has no local store, so a paint chosen here would be forgotten as soon as the page reloaded. Your bicycle is green and white.',
  noAthlete: 'there is no athlete row on this device to save it against, so nothing was written',
  failed: (reason: string): string =>
    `That could not be saved, so your bicycle has the paint it had: ${reason}`,
} as const;

/** The three choices, and what saving one said. */
export function BicyclePanel({
  port,
  bicyclePaint,
  onBicyclePaintChange,
}: {
  readonly port?: AthleteBicyclePaintPort | undefined;
  readonly bicyclePaint?: BicyclePaint | undefined;
  readonly onBicyclePaintChange?: ((paint: BicyclePaint | undefined) => void) | undefined;
}): JSX.Element {
  const current = parseBicyclePaint(bicyclePaint);
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  async function choose(store: AthleteBicyclePaintPort, chosen: BicyclePaint): Promise<void> {
    try {
      // ⚠️ The return is read, not discarded: `undefined` is a write that
      // landed nowhere (`YouGroup.tsx` §`UNITS_NO_ATHLETE`).
      const saved = await store.store.setAthleteBicyclePaint(store.athleteId, chosen);
      if (saved === undefined) {
        setMessage({ tone: 'danger', text: BICYCLE_WORDS.failed(BICYCLE_WORDS.noAthlete) });
        return;
      }
      // What landed, not what was asked for.
      onBicyclePaintChange?.(saved.bicyclePaint);
      setMessage({ tone: 'success', text: BICYCLE_WORDS.saved });
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      setMessage({ tone: 'danger', text: BICYCLE_WORDS.failed(reason) });
    }
  }

  return (
    <section className="oyl-panel" aria-labelledby="oyl-bicycle-heading">
      {/* Absent rather than disabled with nothing to write to, its ⓘ too: the kit's rule. */}
      {port === undefined ? (
        <>
          <h3 id="oyl-bicycle-heading">{BICYCLE_WORDS.heading}</h3>
          <StatusMessage tone="warning" label="No local store">
            {BICYCLE_WORDS.noStore}
          </StatusMessage>
        </>
      ) : (
        <>
          <SectionHeading
            level={3}
            id="oyl-bicycle-heading"
            help={
              <>
                <p className="oyl-muted">{BICYCLE_WORDS.others}</p>
                <p className="oyl-muted">{BICYCLE_WORDS.kept}</p>
              </>
            }
          >
            {BICYCLE_WORDS.heading}
          </SectionHeading>
          <p id="oyl-bicycle-realistic-only" className="oyl-muted">
            {BICYCLE_WORDS.realisticOnly}
          </p>
          <fieldset className="oyl-bicycle oyl-chips" aria-describedby="oyl-bicycle-realistic-only">
            <legend>{BICYCLE_WORDS.legend}</legend>
            <div className="oyl-chips__options">
              {BICYCLE_PAINTS.map((option) => (
                <label key={option} htmlFor={`oyl-bicycle-${option}`}>
                  <input
                    type="radio"
                    id={`oyl-bicycle-${option}`}
                    name="oyl-bicycle"
                    value={option}
                    checked={current === option}
                    onChange={() => {
                      void choose(port, option);
                    }}
                  />
                  <PaintSwatch paint={option} />
                  {BICYCLE_WORDS.names[option]}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}

      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * A scheme's two colours, the frame's beside its panels', from the numbers the
 * game paints with. Decoration, so hidden: each option is its name.
 */
function PaintSwatch({ paint }: { readonly paint: BicyclePaint }): JSX.Element {
  const { base, panel } = AERO_BIKE_PAINT[paint];
  return (
    <span className="oyl-kit__swatch oyl-bicycle__swatch" aria-hidden="true">
      <span style={{ backgroundColor: paintCss(base) }} />
      <span style={{ backgroundColor: paintCss(panel) }} />
    </span>
  );
}
