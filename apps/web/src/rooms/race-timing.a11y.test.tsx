// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The room's timing, said beside the gaps — #3851, the owner's decision of
 * 2026-12-06 (#3751, spike 0047): the race's result says *"Gaps under half a
 * second are within the room's timing."* wherever it shows a gap between
 * riders, which is wherever two or more riders have a finish time. Read back
 * as a rider reads it: the sentence directly after the finish order, in the
 * page's text, and the result audited with it on.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import type { RaceResultRow, RoomsPort } from '../net/rooms-port';
import { mount, settle, type Mounted } from '../testing/mount';
import { RACE_TIMING_TEXT, RaceResult } from './RaceResult';

const ROOM = '0123456789abcdef0123456789abcdef';

function row(place: number | null, finishMs: number | null, you = false): RaceResultRow {
  return {
    place,
    displayName: you ? 'Me' : `Rider ${String(place)}`,
    you,
    finishMs,
    wattsPerKilogram: 3,
    flags: [],
  };
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function result(rows: readonly RaceResultRow[]): Promise<Mounted> {
  const rooms: RoomsPort = {
    create: () => Promise.resolve({ kind: 'unreachable' }),
    join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
    joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    start: () => Promise.resolve({ kind: 'started' }),
    results: () => Promise.resolve({ kind: 'result', rows }),
    blockRider: () => Promise.resolve({ kind: 'blocked' }),
    noticePage: () => undefined,
  };
  const finishers = rows.filter((each) => each.place !== null).length;
  mounted = await mount(
    <main>
      <h1>Game</h1>
      <RaceResult rooms={rooms} roomId={ROOM} finishers={finishers} ownWatts={undefined} />
    </main>,
  );
  await settle();
  return mounted;
}

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the race’s result says what a small gap means — #3851', () => {
  it('says it directly after the finish order when riders have times to be apart', async () => {
    const view = await result([row(1, 3_600_000), row(2, 3_600_300, true), row(null, null)]);
    const order = view.container.querySelector('ol');
    expect(order).not.toBeNull();
    const after = order!.nextElementSibling;
    expect(after?.tagName).toBe('P');
    expect(text(after)).toBe('Gaps under half a second are within the room’s timing.');
    expect(RACE_TIMING_TEXT).toBe(text(after));
    // Once, in the result's own section, and in what the page reads out.
    const section = view.container.querySelector('section[aria-labelledby]');
    expect(text(section).split(RACE_TIMING_TEXT)).toHaveLength(2);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('does not say it where no gap between riders is shown', async () => {
    // One finisher: one time, and nobody to be a gap from.
    const view = await result([row(1, 3_600_000, true), row(null, null)]);
    expect(view.container.querySelector('ol')).not.toBeNull();
    expect(text(view.container)).not.toContain(RACE_TIMING_TEXT);
  });
});
