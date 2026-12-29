// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where the two apps are, for a rider whose browser cannot reach a trainer —
 * #5059. The addresses `README.md` gives; `BrowserCopyNotice.a11y.test.tsx` holds
 * the two together. Said only in a browser: the apps never show this.
 */

import type { JSX } from 'react';

export const APP_STORE_URL = 'https://apps.apple.com/app/on-your-left-cycling/id6840628303';
export const GOOGLE_PLAY_URL =
  'https://play.google.com/store/apps/details?id=dev.openzigs.onyourleft';

/** One sentence naming both, each a link. ⚠️ Draft wording for the owner. */
export function StoreLinks(): JSX.Element {
  return (
    <>
      The app is free, on the{' '}
      <a href={APP_STORE_URL} target="_blank" rel="noreferrer">
        App Store
      </a>{' '}
      and on{' '}
      <a href={GOOGLE_PLAY_URL} target="_blank" rel="noreferrer">
        Google Play
      </a>{' '}
      (each opens in a new tab).
    </>
  );
}
