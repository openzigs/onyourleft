// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What handing one ride to an upload page needs from outside itself — #5064.
 *
 * Built in `main.tsx` over `platform.ts`, and passed down like every other port:
 * the button is drawn by the accessibility suite, which can neither save a file
 * nor open a browser.
 */

import type { AthleteId } from '@onyourleft/store';

import type { SharedExportStore } from '../transfer/export-shared';
import type { DownloadableFile, SavedTo } from '../transfer/store-port';

export interface SendRidePort {
  readonly athleteId: AthleteId;
  readonly store: SharedExportStore;
  /** Save `file`. A rejection is a file that was not saved. */
  save(file: DownloadableFile): Promise<SavedTo>;
  /** Open `address` in the rider's own browser. This app requests nothing. */
  openPage(address: string): void;
}
