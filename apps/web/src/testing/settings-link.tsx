// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Press a link that points at a setting, and say which Settings group it
 * opened — #3642. Since Settings became a list of groups, a link that names a
 * setting goes to the group that holds it; one left pointing at `#/settings`
 * would open the bare list on a phone, where the setting is not.
 *
 * The press is the rider's: a click on the link where its own test drew it,
 * which moves the address as a browser does. The address it left is then
 * opened in the real shell over the populated fixture, the way a reload or
 * the app's own router reads it, and the heading focus would move to — the
 * chosen group's `h2` — is what is returned.
 *
 * Test support: it calls `expect`, and is imported only by tests.
 */

import { act } from 'react';
import { expect } from 'vitest';

import { SELECTED_HEADING_ID } from '../shell/ListDetail';
import { routeById } from '../shell/routes';

import { openRoute } from './hierarchy-walk';

/**
 * Click `link`, open where it led in the shell, and answer the chosen group's
 * heading. #3645: given `holding`, also require that words — a section's
 * heading — are on the group it opened.
 */
export async function pressSettingsLink(
  link: HTMLAnchorElement | undefined,
  holding?: string,
): Promise<string> {
  expect(link, 'no link to press').toBeDefined();
  await act(async () => {
    link?.click();
    await Promise.resolve();
  });
  const led = globalThis.location.hash;
  expect(led.startsWith('#/settings'), `the link led to ${led}, not to Settings`).toBe(true);
  // A fresh shell at that address, as a reload would open it.
  const shell = await openRoute(routeById('settings'), true, undefined, {}, led);
  const heading = shell.container.querySelector(`#${SELECTED_HEADING_ID}`)?.textContent ?? '';
  const headings = [...shell.container.querySelectorAll('main h3')].map(
    (each) => each.textContent ?? '',
  );
  shell.unmount();
  if (holding !== undefined) {
    expect(headings, `the group ${led} opened holds no “${holding}”`).toContain(holding);
  }
  return heading;
}
