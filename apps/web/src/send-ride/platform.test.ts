// SPDX-License-Identifier: AGPL-3.0-or-later

/** How a page is opened in the rider's own browser, from a browser and from each app — #5064. */

import { describe, expect, it } from 'vitest';

import { appShell } from '../testing/app-files';

import { pageOpener, type PageWindow } from './platform';

const PAGE = 'https://example.test/upload';

function fakePage(): { readonly page: PageWindow; readonly went: (readonly unknown[])[] } {
  const went: (readonly unknown[])[] = [];
  return {
    went,
    page: {
      open: (...given: readonly unknown[]) => {
        went.push(['open', ...given]);
        return null;
      },
      location: {
        assign: (address: string | URL) => {
          went.push(['assign', address]);
        },
      },
    },
  };
}

describe('opening the page', () => {
  it('in a browser, a tab that is told neither who opened it nor from where', () => {
    const { page, went } = fakePage();
    pageOpener(undefined, page)(PAGE);
    expect(went).toStrictEqual([['open', PAGE, '_blank', 'noopener,noreferrer']]);
  });

  it.each(['android', 'ios'])(
    'in the %s app, its own window, which the shell hands to the system',
    (platform) => {
      const { page, went } = fakePage();
      pageOpener(appShell(platform), page)(PAGE);
      expect(went).toStrictEqual([['assign', PAGE]]);
    },
  );
});
