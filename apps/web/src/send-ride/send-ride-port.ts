// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What handing one ride to an upload page needs from outside itself — #5064.
 *
 * Built in `main.tsx` over `transfer/save-file.ts` and `platform.ts`, and passed down like every other port:
 * the button is drawn by the accessibility suite, which can neither save a file
 * nor open a browser.
 */

import type { AthleteId } from '@onyourleft/store';

import type { SharedExportStore } from '../transfer/export-shared';
import type { SaveFile } from '../transfer/store-port';

export interface SendRidePort {
  readonly athleteId: AthleteId;
  readonly store: SharedExportStore;
  /** `transfer/save-file.ts`'s, the one way a file is saved (#5068). */
  readonly save: SaveFile;
  /**
   * Whether a ride is being recorded. While one is, the page is not opened by
   * itself: it would leave the ride, and `useRecordingGuard` would ask about it.
   */
  rideInProgress(): boolean;
  /** Open `address` in the rider's own browser. This app requests nothing. */
  openPage(address: string): void;
}
