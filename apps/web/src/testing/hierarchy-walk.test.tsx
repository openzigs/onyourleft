// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { DRAFT_STORAGE_KEY } from '../routing/draft-storage';
import { ALL_ROUTES, routeById } from '../shell/routes';

import { openRoute } from './hierarchy-walk';
import type { Mounted } from './mount';

/**
 * #3709: the power curve's chart is a `React.lazy` chunk, and on a loaded
 * machine its `import()` is a module transform away — longer than the walk's
 * settle takes to find the page still. Held here as a chunk that arrives late,
 * on purpose: a walk that did not load it before the route rendered reads the
 * page without the chart's text.
 */
vi.mock('../detail/PowerCurveChart', async (importOriginal) => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 50);
  });
  return importOriginal();
});

describe('openRoute — #864', () => {
  afterEach(() => {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  });

  it('takes the populated fixture’s route draft away when the shell is unmounted', async () => {
    const builder = ALL_ROUTES.find((route) => route.id === 'route-builder');
    if (builder === undefined) throw new Error('the route table has no route builder');
    const mounted = await openRoute(builder, true);
    // The control: the fixture did write it, so its absence below is the unmount's.
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).not.toBeNull();

    mounted.unmount();

    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
  });
});

describe('openRoute — #3709', () => {
  let mounted: Mounted | undefined;

  afterEach(() => {
    mounted?.unmount();
    mounted = undefined;
    globalThis.location.hash = '';
  });

  it('reads a ride’s power curve chart, however late its chunk arrives', async () => {
    mounted = await openRoute(routeById('activity-detail'), true);
    const text = document.body.textContent;
    // The control: the curve's section and its table are not in the chunk, so
    // the ride did reach the curve; only the drawing's own words depend on it.
    expect(text).toContain('Best average power (W) for each length of time');
    expect(text).toContain('How long the effort lasted');
  });
});
