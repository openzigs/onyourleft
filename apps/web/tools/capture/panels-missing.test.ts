// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/** #4937: a feature scene's ride screen, whole or not. jsdom lays nothing out, so the boxes are the test's. */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { panelsMissing } from './panels-missing';

describe('the ride screen of a feature scene — #4937', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  const want = [
    { name: 'power', selector: '.field', label: 'Power' },
    { name: 'controls', selector: '.controls' },
  ];
  const lay = (html: string, box: Partial<DOMRect> = {}): string[] => {
    document.body.innerHTML = html;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      ...{ left: 10, top: 10, right: 90, bottom: 60, width: 80, height: 50 },
      ...box,
    } as DOMRect);
    return panelsMissing(want);
  };
  const field = '<p class="field"><b class="oyl-hud__label">Power (3 s)</b></p>';
  const controls = '<div class="controls"></div>';

  it('is whole with every panel on it', () => {
    expect(lay(field + controls)).toEqual([]);
  });

  it('is missing one that is not there, is another’s, is faded, hidden or off the picture', () => {
    expect(lay(field)).toEqual(['controls']);
    expect(lay(field.replace('Power', 'Pacer') + controls)).toEqual(['power']);
    expect(lay(`${field}<div style="opacity:0.2">${controls}</div>`)).toEqual(['controls']);
    expect(lay(`${field}<div style="visibility:hidden">${controls}</div>`)).toEqual(['controls']);
    expect(lay(field + controls, { left: 5_000, right: 5_080 })).toEqual(['power', 'controls']);
    expect(lay(field + controls, { width: 0 })).toEqual(['power', 'controls']);
  });
});
