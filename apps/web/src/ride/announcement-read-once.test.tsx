// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Ride screen reads the rider's announcement choice ONCE — #740 (#655's
 * review, N2).
 *
 * Two components decide between them who answers a held *Set*: the ERG form
 * (`TrainerPanel`, with announcements off) and the ride's one region
 * (`RideAnnouncer`, with them on). Each used to read the choice for itself.
 * They agreed only because both read this device's storage in one mount pass,
 * and a storage double handed to either would have made the rider hear the
 * answer twice or never. Now `RideView` reads it and hands the same object to
 * both; this counts the reads, through the real module, so a second one is red.
 */

import { expandWorkout, RAMP_TEST, tailorWorkout } from '@onyourleft/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mount, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';

import { ridingSnapshot, stubRideController } from './testing';

const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock('../game/hud/announce-preference', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../game/hud/announce-preference')>();
  return {
    ...actual,
    readAnnouncementPreference: (...args: Parameters<typeof actual.readAnnouncementPreference>) => {
      reads.count += 1;
      return actual.readAnnouncementPreference(...args);
    },
  };
});

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
});

describe('the Ride screen and its announcement choice — #740', () => {
  it('reads it once, for the ERG form and the ride’s one region together', async () => {
    reads.count = 0;
    const stub = stubRideController({ ...ridingSnapshot(), workout: undefined });
    mounted = await mount(<RideView controller={stub.controller} />);
    await settle();
    // The region is there, so a count of one is not a screen that rendered
    // neither voice.
    expect(document.querySelector('[data-oyl-announcer="ride"]')).not.toBeNull();
    expect(reads.count).toBe(1);
  });
});

describe('a threshold test’s cue line is not a second voice — #3685', () => {
  it('is plain text, outside every live region, with the ride’s one region beside it', async () => {
    const workout = tailorWorkout(RAMP_TEST.template, {});
    const timeline = expandWorkout(workout);
    const stub = stubRideController({
      ...ridingSnapshot(),
      workout: {
        name: workout.name,
        status: 'running',
        // The ramp's effort, 0:04 in: "The ramp starts now." is on the line.
        elapsedSeconds: 484,
        totalSeconds: timeline.totalSeconds,
        holdingWatts: 150,
        nowRiding: '1 min at 60%',
        fault: undefined,
        rescue: undefined,
        timeline,
        thresholdWatts: 250,
        test: {
          kind: 'ramp',
          stage: 'effort',
          endedBy: undefined,
          over: undefined,
          effort: { startsAt: 480, endsAt: 480 + 24 * 60, power: [] },
        },
      },
    });
    mounted = await mount(<RideView controller={stub.controller} />);
    await settle();
    const line = document.querySelector('[data-oyl-test-cue]');
    expect(line?.querySelector('[data-oyl-test-cue-text]')?.textContent).toBe(
      'The ramp starts now.',
    );
    expect(line?.closest('[aria-live], [role="status"], [role="alert"], [role="log"]')).toBeNull();
    expect(line?.hasAttribute('aria-live')).toBe(false);
    expect(document.querySelectorAll('[data-oyl-announcer="ride"]')).toHaveLength(1);
  });
});
