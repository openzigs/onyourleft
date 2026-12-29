// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The two things {@link SendRidePort} needs of the platform: save a file, and
 * open a page in the rider's own browser — #5064.
 *
 * ## Saving
 *
 * `transfer/save-file.ts`, which every file this client saves goes through.
 *
 * ## Opening
 *
 * By the time the file is saved the press is over, and a page may open a window
 * only for a moment after a press.
 *
 * - **In a browser** a new tab is asked for all the same, because saving takes
 *   far less than the few seconds a browser allows. One that refuses says
 *   nothing a page can read (`noopener` answers `null` either way), which is why
 *   the message under the button always carries the page as a link too.
 * - **In a shell** the app's own window is pointed at the address. Capacitor
 *   hands any address that is not the app's to the system and cancels the
 *   navigation (`Bridge.launchIntent`; `WebViewDelegationHandler`'s
 *   `decidePolicyFor`), so the app stays where it was. A new window would not do:
 *   iOS opens none once the press is over, and the save screen comes in between.
 */

import { platformCapacitor, shellKind, type CapacitorGlobal } from '../support/capacitor';
import { platformFileSaver, type ShellSaveModule } from '../transfer/save-file';

import type { SendRidePort } from './send-ride-port';

/** The window this page may open or point elsewhere. */
export type PageWindow = Pick<Window, 'open'> & { readonly location: Pick<Location, 'assign'> };

export function sendRidePlatform(
  capacitor: CapacitorGlobal | undefined = platformCapacitor(),
  load?: () => Promise<ShellSaveModule>,
  page: PageWindow = window,
): Pick<SendRidePort, 'save' | 'openPage'> {
  const { save } = platformFileSaver(capacitor, load);
  if (shellKind(capacitor) === undefined) {
    return {
      save,
      openPage: (address) => {
        page.open(address, '_blank', 'noopener,noreferrer');
      },
    };
  }
  return {
    save,
    openPage: (address) => {
      page.location.assign(address);
    },
  };
}
