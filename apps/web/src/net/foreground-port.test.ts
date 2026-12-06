// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { documentForegroundPort, type ForegroundTargets } from './foreground-port';

/** A page and a window to fire events at, the page's visibility set by the test. */
function targets(): {
  readonly targets: ForegroundTargets;
  readonly set: (state: DocumentVisibilityState) => void;
  readonly page: EventTarget;
  readonly window: EventTarget;
} {
  const page = new EventTarget();
  const window = new EventTarget();
  let state: DocumentVisibilityState = 'visible';
  const document = Object.defineProperty(page, 'visibilityState', { get: () => state });
  return {
    targets: { document, window } as unknown as ForegroundTargets,
    set: (next) => {
      state = next;
    },
    page,
    window,
  };
}

describe('the page’s own foreground signal — #3750', () => {
  it('says whether the page is visible', () => {
    const t = targets();
    const port = documentForegroundPort(t.targets);
    expect(port.isForeground()).toBe(true);
    t.set('hidden');
    expect(port.isForeground()).toBe(false);
  });

  it('tells of a return on the change to visible, never on the change away, and on the network coming back', () => {
    const t = targets();
    const port = documentForegroundPort(t.targets);
    let returns = 0;
    const stop = port.onForegroundReturn(() => {
      returns += 1;
    });
    t.set('hidden');
    t.page.dispatchEvent(new Event('visibilitychange'));
    expect(returns).toBe(0);
    t.set('visible');
    t.page.dispatchEvent(new Event('visibilitychange'));
    expect(returns).toBe(1);
    t.window.dispatchEvent(new Event('online'));
    expect(returns).toBe(2);
    stop();
    t.page.dispatchEvent(new Event('visibilitychange'));
    t.window.dispatchEvent(new Event('online'));
    expect(returns).toBe(2);
  });
});
