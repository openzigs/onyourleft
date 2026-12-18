// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What the segment's board says when the instance holds the segment already
 * from a rider hidden from this one (#4448): not "Published", which the next
 * read would contradict, but that this name and path could not be published,
 * with no reason given and naming nobody (maintainer decision 2026-12-17). `instance/leaderboard-port.test.ts` reads the outcome as `hidden`
 * through the real instance; this reads what the rendered board says of it.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createSegment,
  geographicPosition,
  unixSeconds,
  type DegreesLatitude,
  type DegreesLongitude,
} from '@onyourleft/domain';
import { athleteId, segmentId, type SegmentRecord } from '@onyourleft/store';

import type { LeaderboardPort } from '../instance/leaderboard-port';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { InstanceBoard, publishedByAnotherSentence } from './InstanceBoard';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const LOCAL = athleteId('local');

const SEGMENT: SegmentRecord = (() => {
  const made = createSegment({
    id: 'local-1',
    createdBy: LOCAL,
    name: 'Quarry climb',
    sport: 'ride',
    geometry: Array.from({ length: 6 }, (_, index) =>
      geographicPosition((51.5 + index * 0.001) as DegreesLatitude, -0.12 as DegreesLongitude),
    ),
    elevationSource: 'none',
    visibility: 'public',
    createdAt: unixSeconds(1_790_000_000),
  });
  return { ...made, id: segmentId(made.id), createdBy: LOCAL };
})();

/** A port whose publish answers `outcome`, on a segment not published here. */
function port(outcome: Awaited<ReturnType<LeaderboardPort['publish']>>): LeaderboardPort {
  return {
    offered: () => true,
    instanceName: () => 'rides.example.org',
    publishRefusal: () => Promise.resolve(undefined),
    standing: () => Promise.resolve({ kind: 'not-published', segmentId: 'a'.repeat(32) }),
    publish: () => Promise.resolve(outcome),
    withdrawSegment: () => Promise.resolve(false),
    board: () => Promise.resolve(undefined),
    flagEffort: () => Promise.resolve('refused'),
    flagHazard: () => Promise.resolve('refused'),
    share: () => Promise.resolve({ rides: 0, notSynced: 0, failed: 0 }),
    withdraw: () => Promise.resolve({ rides: 0, notSynced: 0, failed: 0 }),
    listSegments: () => Promise.resolve([]),
    addSegment: () => Promise.resolve('added'),
    sweepZones: () => Promise.resolve(undefined),
  };
}

async function publish(): Promise<void> {
  const found = queryAll<HTMLButtonElement>(document.body, 'button').find(
    (each) => (each.textContent ?? '').trim() === 'Publish to rides.example.org',
  );
  expect(found).toBeDefined();
  await act(async () => {
    found?.click();
    await Promise.resolve();
  });
  await settle();
}

const said = (): string => document.querySelector('[role="status"]')?.textContent ?? '';

describe('publishing a segment the instance holds already (#4448)', () => {
  it('says this name and path could not be published, giving no reason and naming nobody', async () => {
    mounted = await mount(<InstanceBoard port={port('hidden')} segment={SEGMENT} efforts={[]} />);
    await publish();
    expect(said()).toContain(publishedByAnotherSentence('rides.example.org'));
    expect(said()).toContain(
      'rides.example.org could not publish this segment under this exact name and path.',
    );
    expect(said()).not.toMatch(/another rider|hidden|already has/i);
    expect(said()).not.toContain('Published on');
  });

  it('the control: a segment published says so', async () => {
    mounted = await mount(
      <InstanceBoard port={port('published')} segment={SEGMENT} efforts={[]} />,
    );
    await publish();
    expect(said()).toContain('Published on rides.example.org.');
  });
});
