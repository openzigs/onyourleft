// SPDX-License-Identifier: AGPL-3.0-or-later

/** ADR 0040 D-11's disclosure, as the three places a rider writes show it (#836). */

import type { JSX } from 'react';

import { KeptVisible } from '../design/KeptVisible';
import {
  RIDER_TEXT_DISCLOSURE_DETAIL,
  RIDER_TEXT_DISCLOSURE_LEAD,
  RIDER_TEXT_MODEL_WARNING,
} from './disclosure';

/**
 * The id of Settings → AI analysis's one disclosure — #3646. The group draws
 * it once above the goals box and the documents panel, which are told
 * `disclosure="above"` and name it as their control's description.
 */
export const RIDER_TEXT_DISCLOSURE_ID = 'oyl-rider-text-disclosure';

/**
 * Where a box or panel's disclosure is (#3646): `'here'`, under it, as a
 * ride's page draws its note's; or `'above'`, drawn once by the page at
 * {@link RIDER_TEXT_DISCLOSURE_ID}, which the control names as its description.
 */
export type RiderTextDisclosurePlace = 'here' | 'above';

export function RiderTextDisclosure({
  id,
}: {
  /** Set where a control elsewhere names this disclosure as its description (#3646). */
  readonly id?: string | undefined;
}): JSX.Element {
  return (
    <KeptVisible id={id}>
      <p className="oyl-muted">
        <strong>{RIDER_TEXT_DISCLOSURE_LEAD}</strong> {RIDER_TEXT_DISCLOSURE_DETAIL}
      </p>
      <p className="oyl-muted">{RIDER_TEXT_MODEL_WARNING}</p>
    </KeptVisible>
  );
}
