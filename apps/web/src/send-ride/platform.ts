// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The two things {@link SendRidePort} needs of the platform: save a file, and
 * open a page in the rider's own browser — #5064.
 *
 * ## Saving
 *
 * A browser takes a `download` anchor (`transfer/browser.ts`). A native shell's
 * WebView does nothing with one and says nothing, so there the file goes through
 * the shell's `SaveFile` plugin, the system's own save screen
 * (`apps/mobile/src/save-file/`). A plugin that fails is a file that was not
 * saved, never a quiet fall back to an anchor that saves nothing.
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

import type * as Mobile from '@onyourleft/mobile';

import { platformCapacitor, shellKind, type CapacitorGlobal } from '../support/capacitor';
import { saveWithAnchor } from '../transfer/browser';

import type { SendRidePort } from './send-ride-port';

/** What saving in a shell needs of `@onyourleft/mobile`: named as a type, loaded by an `import()`. */
export type ShellSaveModule = Pick<typeof Mobile, 'capacitorSaveFilePlugin' | 'saveFileInShell'>;

const loadShellSave = async (): Promise<ShellSaveModule> => import('@onyourleft/mobile');

/** The window this page may open or point elsewhere. */
export type PageWindow = Pick<Window, 'open'> & { readonly location: Pick<Location, 'assign'> };

export function sendRidePlatform(
  capacitor: CapacitorGlobal | undefined = platformCapacitor(),
  load: () => Promise<ShellSaveModule> = loadShellSave,
  page: PageWindow = window,
): Pick<SendRidePort, 'save' | 'openPage'> {
  if (shellKind(capacitor) === undefined) {
    return {
      save: (file) => {
        saveWithAnchor(file);
        return Promise.resolve('downloads');
      },
      openPage: (address) => {
        page.open(address, '_blank', 'noopener,noreferrer');
      },
    };
  }
  return {
    save: async (file) => {
      const mobile = await load();
      const saved = await mobile.saveFileInShell(
        mobile.capacitorSaveFilePlugin(),
        file.fileName,
        file.bytes,
      );
      return saved ? 'chosen' : 'cancelled';
    },
    openPage: (address) => {
      page.location.assign(address);
    },
  };
}
