// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4709: **each part of a ride's load is timed where a browser's tools read
 * it** — `load-marks.ts`. That a real load writes every part is
 * `realistic-loading-tasks.test.tsx` (the host's) and
 * `realistic-textures.test.ts` §"#4709" (the view's `prepare`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { clearLoadParts, LOAD_MARK_PREFIX, loadPart } from './load-marks';

const ours = (): PerformanceEntry[] =>
  performance.getEntriesByType('measure').filter((each) => each.name.startsWith(LOAD_MARK_PREFIX));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  performance.clearMeasures();
});

describe('a part of the load, timed — #4709', () => {
  it('writes one measure, named for the part, from its begin to its end', () => {
    let clock = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const ended = loadPart('view');
    // Nothing is written until the part ends.
    expect(ours()).toEqual([]);
    clock = 1_250;
    ended();
    const written = ours();
    expect(written.map((each) => each.name)).toEqual(['oyl-load:view']);
    expect(written[0]?.startTime).toBe(1_000);
    expect(written[0]?.duration).toBe(250);
  });

  it('writes a part once, however often its end is called', () => {
    const ended = loadPart('plan');
    ended();
    ended();
    expect(ours()).toHaveLength(1);
  });

  it('keeps two parts apart, and two loads of one part', () => {
    loadPart('files')();
    loadPart('plan')();
    loadPart('plan')();
    expect(
      ours()
        .map((each) => each.name)
        .sort(),
    ).toEqual(['oyl-load:files', 'oyl-load:plan', 'oyl-load:plan']);
  });

  it('loads the ride all the same where the browser refuses the measure', () => {
    vi.spyOn(performance, 'measure').mockImplementation(() => {
      throw new Error('no measures here');
    });
    expect(() => {
      loadPart('gpu')();
    }).not.toThrow();
  });

  it('loads the ride all the same where there is no User Timing at all', () => {
    vi.stubGlobal('performance', { now: () => 0 });
    expect(() => {
      loadPart('links')();
      clearLoadParts();
    }).not.toThrow();
    vi.stubGlobal('performance', undefined);
    expect(() => {
      loadPart('links')();
      clearLoadParts();
    }).not.toThrow();
  });
});

describe('the load before, forgotten at the press — #4709', () => {
  it('clears this module’s measures and nobody else’s', () => {
    loadPart('files')();
    loadPart('whole')();
    performance.measure('somebody-else', { start: 1, end: 2 });
    clearLoadParts();
    expect(ours()).toEqual([]);
    expect(performance.getEntriesByName('somebody-else')).toHaveLength(1);
  });

  it('leaves the ride alone where the browser refuses the read', () => {
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => {
      throw new Error('no entries here');
    });
    expect(() => {
      clearLoadParts();
    }).not.toThrow();
  });
});
