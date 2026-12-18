// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The riders near you on the HUD — #2386: audited in the HUD the game mounts,
 * a labelled section with no live region in it (`NearbyRiders.tsx` says why),
 * a race's standings preferred where both are handed in, hidden by the
 * rider's choice like the other panels, and sharing a loop's place with the
 * lap splits as the standings do. Where it is drawn is the standings' CSS.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  seconds,
  unixSeconds,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import { auditAccessibility, formatViolations } from '../../a11y/audit';
import { mount, queryAll, type Mounted } from '../../testing/mount';
import type { RaceStandingsView } from '../room-ride';
import { atStartLine } from '../simulation';
import { HudPanel, type HudPanelProps } from './HudPanel';
import { DEFAULT_HUD_LAYOUT } from './hud-layout-preference';
import { LAP_SPLITS_TEXT } from './lap-splits';
import { NEARBY_TEXT, type NearbyRidersView } from './nearby-riders';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function route(loop = false): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 8; index += 1) {
    const out = loop && index > 4 ? 8 - index : index;
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (out * 100) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return routeProfile(points, { loop });
}

const NEARBY: NearbyRidersView = {
  ahead: 1,
  behind: 0,
  lines: [
    { key: 'pacer', who: 'Pacer', gap: '−6 s', distance: '54 m', figure: '2.5 W/kg', you: false },
    { key: 'you', who: 'You', gap: '', distance: '', figure: '3.1 W/kg', you: true },
  ],
};

const STANDINGS: RaceStandingsView = {
  place: 1,
  of: 1,
  lines: [
    { riderId: 1, place: 1, who: 'You', gap: '', figure: '3.1 W/kg', flagged: false, you: true },
  ],
};

async function hud(more: Partial<HudPanelProps> = {}, loop = false): Promise<void> {
  const profile = route(loop);
  mounted = await mount(
    <main>
      <h1>Ride</h1>
      <HudPanel
        profile={profile}
        state={atStartLine(profile)}
        cadence={{ value: 88, live: true }}
        heartRate={{ value: 150, live: true }}
        chases={[]}
        onPause={() => undefined}
        onEnd={() => undefined}
        paused={false}
        announcement=""
        {...more}
      />
    </main>,
  );
}

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

const panel = (): Element | null =>
  document.querySelector(`section[aria-label="${NEARBY_TEXT.name}"]`);

describe('the riders near you on the HUD — #2386', () => {
  it('audits clean', async () => {
    await hud({ nearby: NEARBY });
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('is a labelled section, saying how many are ahead and behind first, then each line, the rider’s own marked', async () => {
    await hud({ nearby: NEARBY });
    expect(text(panel()?.querySelector('p'))).toBe('1 ahead of you, 0 behind.');
    expect([...(panel()?.querySelectorAll('li') ?? [])].map(text)).toEqual([
      'Pacer −6 s 54 m 2.5 W/kg',
      'You 3.1 W/kg',
    ]);
    expect([...(panel()?.querySelectorAll('[aria-current="true"]') ?? [])].map(text)).toEqual([
      'You 3.1 W/kg',
    ]);
    expect(panel()?.querySelector('ul')?.getAttribute('role')).toBe('list');
  });

  it('is never a live region: it is read on request, never announced every second', async () => {
    await hud({ nearby: NEARBY });
    expect(panel()?.querySelector('[aria-live], [role="status"], [role="log"]')).toBeNull();
    expect(panel()?.closest('[aria-live]')).toBeNull();
  });

  it('is hidden when the rider turned it off, as the other panels are', async () => {
    await hud({ nearby: NEARBY, layout: { ...DEFAULT_HUD_LAYOUT, hidden: ['nearby'] } });
    expect(panel()).toBeNull();
  });

  it('gives way to a race’s standings where both are handed in', async () => {
    await hud({ nearby: NEARBY, standings: STANDINGS });
    expect(panel()).toBeNull();
    expect(document.querySelector('section[aria-label="Race standings"]')).not.toBeNull();
  });

  it('does not take a race’s place when the rider turned the standings off', async () => {
    await hud({
      nearby: NEARBY,
      standings: STANDINGS,
      layout: { ...DEFAULT_HUD_LAYOUT, hidden: ['standings'] },
    });
    expect(panel()).toBeNull();
    expect(document.querySelector('section[aria-label="Race standings"]')).toBeNull();
  });

  it('shares a loop’s place with the lap splits, and swaps with them as the standings do', async () => {
    const laps = [
      {
        startedAt: unixSeconds(1_800_000_000),
        elapsedTime: seconds(312),
        movingTime: seconds(312),
        distance: route(true).totalDistance,
        averagePower: watts(205),
      },
    ];
    await hud({ nearby: NEARBY, laps, lapSeconds: 20 }, true);
    expect(panel()).not.toBeNull();
    const showLaps = queryAll<HTMLButtonElement>(document, 'button').find(
      (button) => button.textContent === LAP_SPLITS_TEXT.showLaps,
    );
    expect(showLaps).toBeDefined();
    await act(async () => {
      showLaps?.click();
      await Promise.resolve();
    });
    expect(panel()).toBeNull();
    const showRiders = queryAll<HTMLButtonElement>(document, 'button').find(
      (button) => button.textContent === NEARBY_TEXT.show,
    );
    expect(showRiders).toBeDefined();
    await act(async () => {
      showRiders?.click();
      await Promise.resolve();
    });
    expect(panel()).not.toBeNull();
  });

  it('also draws the lap splits behind the panel, for a window under 47 rem tall where it is clipped', async () => {
    const laps = [
      {
        startedAt: unixSeconds(1_800_000_000),
        elapsedTime: seconds(312),
        movingTime: seconds(312),
        distance: route(true).totalDistance,
        averagePower: watts(205),
      },
    ];
    await hud({ nearby: NEARBY, laps, lapSeconds: 20 }, true);
    const behind = document.querySelectorAll('.oyl-hud__laps--behind-nearby');
    expect(behind).toHaveLength(1);
    // One swap control only: the panel's, so focus has one place to go.
    expect(behind[0]?.querySelector('button')).toBeNull();
    expect(document.querySelectorAll('.oyl-hud__swap')).toHaveLength(1);
  });

  it('draws no spare lap splits with no loop', async () => {
    await hud({ nearby: NEARBY });
    expect(document.querySelector('.oyl-hud__laps')).toBeNull();
  });
});
