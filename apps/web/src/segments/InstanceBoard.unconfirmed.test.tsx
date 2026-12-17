// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What the segment's board says when the hosted sign-up held the request
 * (#3983): publishing, sharing and both flags are held routes, refused
 * `account_unconfirmed` until the rider's address is confirmed, and the board
 * says to confirm it rather than that the instance did not take it.
 * `instance/leaderboard-port.test.ts` reads each refusal as `unconfirmed`
 * through the real instance; this reads what the rendered board says of it.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createSegment,
  geographicPosition,
  seconds,
  metres,
  unixSeconds,
  type DegreesLatitude,
  type DegreesLongitude,
} from '@onyourleft/domain';
import {
  activityId,
  athleteId,
  segmentEffortId,
  segmentId,
  type SegmentEffortRecord,
  type SegmentRecord,
} from '@onyourleft/store';

import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import type {
  InstanceBoard as Board,
  LeaderboardPort,
  SegmentStanding,
} from '../instance/leaderboard-port';
import { mount, queryAll, settle, submitForm, type Mounted } from '../testing/mount';
import { InstanceBoard } from './InstanceBoard';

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

const EFFORT: SegmentEffortRecord = {
  id: segmentEffortId('e1'),
  athleteId: LOCAL,
  segmentId: SEGMENT.id,
  activityId: activityId('ride-1'),
  startedAt: unixSeconds(1_790_000_100),
  elapsed: seconds(95),
  deviation: metres(3),
  visibility: 'public',
  attributes: {},
};

const BOARD: Board = {
  scope: 'instance',
  period: 'all-time',
  hazardous: false,
  rows: [
    {
      rank: 1,
      rider: 'Bea',
      yours: false,
      elapsedSeconds: 90,
      effortId: 'b'.repeat(32),
      excluded: null,
    },
  ],
};

/** A port whose every held call was held, as the hosted sign-up holds them. */
function heldPort(standing: SegmentStanding): LeaderboardPort {
  return {
    offered: () => true,
    instanceName: () => 'rides.example.org',
    publishRefusal: () => Promise.resolve(undefined),
    standing: () => Promise.resolve(standing),
    publish: () => Promise.resolve('unconfirmed'),
    withdrawSegment: () => Promise.resolve(true),
    board: () => Promise.resolve(BOARD),
    flagEffort: () => Promise.resolve('unconfirmed'),
    flagHazard: () => Promise.resolve('unconfirmed'),
    share: () => Promise.resolve({ rides: 0, notSynced: 0, failed: 1, unconfirmed: true }),
    withdraw: () => Promise.resolve({ rides: 1, notSynced: 0, failed: 0 }),
    listSegments: () => Promise.resolve([]),
    addSegment: () => Promise.resolve('added'),
    sweepZones: () => Promise.resolve(undefined),
  };
}

const button = (name: string): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(document.body, 'button').find(
    (each) => (each.textContent ?? '').trim() === name,
  );

async function press(name: string): Promise<void> {
  const found = button(name);
  expect(found, name).toBeDefined();
  await act(async () => {
    found?.click();
    await Promise.resolve();
  });
  await settle();
}

const said = (): string => document.querySelector('[role="status"]')?.textContent ?? '';

const PUBLISHED: SegmentStanding = { kind: 'published', segmentId: 'a'.repeat(32), yours: false };

describe('the segment board on a held account (#3983)', () => {
  it('says to confirm the address when publishing was held', async () => {
    mounted = await mount(
      <InstanceBoard
        port={heldPort({ kind: 'not-published', segmentId: 'a'.repeat(32) })}
        segment={SEGMENT}
        efforts={[EFFORT]}
      />,
    );
    await press('Publish to rides.example.org');
    expect(said()).toContain(`Nothing was published. ${ACCOUNT_UNCONFIRMED_TEXT}`);
  });

  it('says to confirm the address when sharing was held, after what was shared', async () => {
    mounted = await mount(
      <InstanceBoard port={heldPort(PUBLISHED)} segment={SEGMENT} efforts={[EFFORT]} />,
    );
    await press('Share my efforts on this board');
    expect(said()).toContain(ACCOUNT_UNCONFIRMED_TEXT);
    expect(said()).toContain('Your instance did not take 1 ride');
  });

  it('says to confirm the address when flagging a time was held', async () => {
    mounted = await mount(
      <InstanceBoard port={heldPort(PUBLISHED)} segment={SEGMENT} efforts={[EFFORT]} />,
    );
    const time = queryAll<HTMLFormElement>(document.body, 'form').find((form) =>
      form.textContent?.includes('Flag a time'),
    );
    expect(time).toBeDefined();
    await submitForm(time!);
    await settle();
    expect(said()).toContain(`Nothing was flagged. ${ACCOUNT_UNCONFIRMED_TEXT}`);
  });

  it('says to confirm the address when flagging the segment was held', async () => {
    mounted = await mount(
      <InstanceBoard port={heldPort(PUBLISHED)} segment={SEGMENT} efforts={[EFFORT]} />,
    );
    const hazard = queryAll<HTMLFormElement>(document.body, 'form').find((form) =>
      form.textContent?.includes('as hazardous'),
    );
    expect(hazard).toBeDefined();
    // Asked twice: the first submit asks, the second flags.
    await submitForm(hazard!);
    await settle();
    expect(said()).toBe('');
    await submitForm(hazard!);
    await settle();
    expect(said()).toContain(`Nothing was flagged. ${ACCOUNT_UNCONFIRMED_TEXT}`);
  });
});
