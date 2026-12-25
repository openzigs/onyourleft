// SPDX-License-Identifier: Apache-2.0

import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { heapCapFlags } from './heap-cap';

describe('the flags of a child whose heap is capped', () => {
  /** V8's own list of every setting, as a process started with them has it. */
  const child = spawnSync(
    process.execPath,
    [...heapCapFlags(24), '--print-flag-values', '-e', '0'],
    {
      encoding: 'utf8',
    },
  );
  const settings = child.stdout.split(/\s+/);

  it('caps the old space at the figure asked for', () => {
    expect(child.status, child.stderr.slice(-800)).toBe(0);
    expect(settings).toContain('--max-old-space-size=24');
  });

  // Each is on by default, so each line is red if what turns it off is dropped
  // or stops meaning this in a later Node. For five of them that is one flag.
  // Either flag turns `concurrent-marking` off, so its line is red only when
  // both are gone (#4823).
  it.each([
    'incremental-marking',
    'concurrent-marking',
    'concurrent-sweeping',
    'parallel-marking',
    'parallel-compaction',
    'parallel-scavenge',
  ])('leaves %s off, so a busy machine cannot decide what fits', (setting) => {
    expect(settings).toContain(`--no-${setting}`);
  });
});
