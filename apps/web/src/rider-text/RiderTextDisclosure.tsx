// SPDX-License-Identifier: AGPL-3.0-or-later

/** ADR 0040 D-11's disclosure, as the three places a rider writes show it (#836). */

import type { JSX } from 'react';

import { KeptVisible } from '../design/KeptVisible';
import { syncOffered } from '../support/release-channel';
import {
  RIDER_TEXT_DISCLOSURE_DETAIL,
  RIDER_TEXT_DISCLOSURE_LEAD,
  RIDER_TEXT_KEPT_HERE,
  RIDER_TEXT_MODEL_WARNING,
} from './disclosure';

/**
 * The id of Settings → AI analysis's one disclosure — #3646. The group draws
 * it once above the goals box and the documents panel, which are told
 * `disclosure="above"` and name it as their control's description.
 */
export const RIDER_TEXT_DISCLOSURE_ID = 'oyl-rider-text-disclosure';

/**
 * Where a box or panel's disclosure is (#3646): `'here'`, under it, whole; or
 * `'above'`, drawn once by the page at {@link RIDER_TEXT_DISCLOSURE_ID}, which
 * the control names as its description. A ride's note has a third place,
 * `'brief'` (#4009, `RiderTextBox.tsx`).
 */
export type RiderTextDisclosurePlace = 'here' | 'above';

/** #4009: what the brief disclosure's press says. */
export const HOW_NOTES_ARE_USED = 'How notes are used';

export function RiderTextDisclosure({
  id,
}: {
  /** Set where a control elsewhere names this disclosure as its description (#3646). */
  readonly id?: string | undefined;
}): JSX.Element {
  return (
    <KeptVisible id={id}>
      <p className="oyl-muted">
        {/* #5059: a copy that cannot sync sends none of it, so it says where it is kept. */}
        {syncOffered() ? (
          <>
            <strong>{RIDER_TEXT_DISCLOSURE_LEAD}</strong> {RIDER_TEXT_DISCLOSURE_DETAIL}
          </>
        ) : (
          <strong>{RIDER_TEXT_KEPT_HERE}</strong>
        )}
      </p>
      <p className="oyl-muted">{RIDER_TEXT_MODEL_WARNING}</p>
    </KeptVisible>
  );
}

/**
 * A ride's note's disclosure — #4009. The whole of it was some twenty lines
 * under a four-line box on every ride's page. The LEAD — where the note is
 * kept, and that it goes to the rider's instance and their model — stays on
 * the screen (#666: what leaves the device and to whom), and the rest, what
 * the instance does with it and why a model reading it matters, is one press
 * away under *How notes are used*. Settings → AI analysis still shows it whole
 * ({@link RiderTextDisclosure}).
 */
export function RiderTextDisclosureBrief(): JSX.Element {
  return (
    <>
      <KeptVisible>
        <p className="oyl-muted">
          {syncOffered() ? RIDER_TEXT_DISCLOSURE_LEAD : RIDER_TEXT_KEPT_HERE}
        </p>
      </KeptVisible>
      <details className="oyl-rider-text__how">
        <summary>{HOW_NOTES_ARE_USED}</summary>
        {syncOffered() ? <p className="oyl-muted">{RIDER_TEXT_DISCLOSURE_DETAIL}</p> : null}
        <p className="oyl-muted">{RIDER_TEXT_MODEL_WARNING}</p>
      </details>
    </>
  );
}
