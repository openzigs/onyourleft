// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #3495 — a group ride keeps the rider's chosen arrangement (the owner's
 * ruling of 2026-11-29). Read off the rendered `HudPanel`, the HUD a game
 * ride mounts, the way a rider and a screen reader meet it:
 *
 * - with focus chosen, the focus readout, and in it a row of its own with
 *   *In line*, *Group* and the draft field, in that order;
 * - the full arrangement as it was, the strip's two fields in its tiers;
 * - the totals strip where the rider chose it;
 * - with no power reading, a dash in both group fields, never a zero;
 * - and a room, a Delivery round and a lap race still holding the full
 *   arrangement (`HudPanel.test.tsx` §"#2383" holds those; one is here too,
 *   beside the group ride, so the split between the two is held in one place).
 *
 * ⚠️ jsdom lays nothing out: whether the row fits is measured in the pinned
 * Chromium, `browser/ride-hud-group.browser.spec.ts` §"#3495".
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  metresPerSecond,
  routeProfile,
  seconds,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import { mount, queryAll, type Mounted } from '../../testing/mount';
import { atStartLine } from '../simulation';

import { NO_READING } from './fields';
import type { GroupRideHud } from './group-ride-hud';
import { FOCUS_NAMES } from './HudCore';
import { HudPanel } from './HudPanel';
import { hudOf, startRace } from './lap-race-testing';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function route(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 20; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return routeProfile(points);
}

const ON_A_WHEEL: GroupRideHud = {
  place: 3,
  of: 6,
  gapMetres: 1.2,
  pullLeftSeconds: undefined,
  groupSpeed: 31 / 3.6,
  targetSpeed: 30 / 3.6,
  live: true,
};

const profile = route();
const base = {
  profile,
  state: {
    ...atStartLine(profile),
    elapsed: seconds(30),
    ride: { speed: metresPerSecond(8), distance: metres(400) },
    input: { power: watts(250), live: true },
  },
  cadence: { value: 88, live: true },
  heartRate: { value: 150, live: true },
  onPause: () => undefined,
  onEnd: () => undefined,
  paused: false,
  announcement: '',
  elapsedSeconds: 754,
  movingSeconds: 700,
  rideTotals: { distance: metres(12_345), climbed: metres(80), averagePower: watts(212) },
  groupRide: ON_A_WHEEL,
  soloDraft: 42,
  soloInDraft: true,
};
const focus = { hidden: [], textSize: 'normal', arrangement: 'focus' } as const;

const labelsIn = (selector: string): (string | null)[] =>
  queryAll(mounted?.container ?? document, `${selector} dt`).map((each) => each.textContent);

const valueIn = (selector: string, label: string): string | undefined =>
  queryAll(mounted?.container ?? document, `${selector} .oyl-hud__field`)
    .find((each) => each.querySelector('dt')?.textContent === label)
    ?.querySelector('dd')?.textContent ?? undefined;

describe('a group ride keeps the rider’s chosen arrangement — #3495', () => {
  it('draws the focus readout, with In line, Group and the draft in a row of its own', async () => {
    mounted = await mount(<HudPanel {...base} layout={focus} />);
    const hud = mounted.container.querySelector('.oyl-hud');
    expect(hud?.getAttribute('data-oyl-hud-arrangement')).toBe('focus');
    expect(mounted.container.querySelector('.oyl-hud__fields--primary')).toBeNull();
    expect(mounted.container.querySelector('.oyl-hud__fields--secondary')).toBeNull();
    expect(labelsIn('.oyl-hud__focus-main')).toEqual(['Power', 'Cadence', 'Heart rate']);
    expect(labelsIn('.oyl-hud__focus-more')).toEqual(['Speed', 'Avg power', 'Distance', 'Elapsed']);
    const row = mounted.container.querySelector('dl.oyl-hud__focus-group');
    expect(row?.getAttribute('aria-label')).toBe(FOCUS_NAMES.group);
    expect(labelsIn('.oyl-hud__focus-group')).toEqual(['In line', 'Group', 'Draft']);
    // The strip's own figures, read where the rider reads them.
    expect(valueIn('.oyl-hud__focus-group', 'In line')).toContain('3');
    expect(valueIn('.oyl-hud__focus-group', 'In line')).toContain('of 6');
    expect(valueIn('.oyl-hud__focus-group', 'Group')).toContain('31');
    expect(valueIn('.oyl-hud__focus-group', 'Draft')).toContain('42');
    // Nothing else is drawn: every label is one of the readout's three rows.
    expect(labelsIn('.oyl-hud')).toEqual([
      ...labelsIn('.oyl-hud__focus-main'),
      ...labelsIn('.oyl-hud__focus-more'),
      ...labelsIn('.oyl-hud__focus-group'),
    ]);
  });

  it('draws the row without the draft on a group ride handed none', async () => {
    mounted = await mount(
      <HudPanel {...base} soloDraft={undefined} soloInDraft={undefined} layout={focus} />,
    );
    expect(labelsIn('.oyl-hud__focus-group')).toEqual(['In line', 'Group']);
  });

  it('keeps the row whole when the ride readings are hidden', async () => {
    mounted = await mount(<HudPanel {...base} layout={{ ...focus, hidden: ['readings'] }} />);
    expect(labelsIn('.oyl-hud__focus-group')).toEqual(['In line', 'Group', 'Draft']);
  });

  it('draws a dash in both group fields with no power reading, never a zero', async () => {
    mounted = await mount(
      <HudPanel {...base} groupRide={{ ...ON_A_WHEEL, live: false }} layout={focus} />,
    );
    for (const label of ['In line', 'Group']) {
      const value = valueIn('.oyl-hud__focus-group', label);
      expect(value, label).toBeDefined();
      expect(value?.startsWith(NO_READING), label).toBe(true);
      expect(value, label).not.toMatch(/^0/);
    }
  });

  it('draws no group row on a solo ride, its draft or not', async () => {
    mounted = await mount(<HudPanel {...base} groupRide={undefined} layout={focus} />);
    expect(mounted.container.querySelector('.oyl-hud__focus')).not.toBeNull();
    expect(mounted.container.querySelector('.oyl-hud__focus-group')).toBeNull();
    expect(labelsIn('.oyl-hud')).not.toContain('Draft');
  });

  it('marks the HUD a group ride whatever is drawn, for the strip rule that cannot see a collapsed field', async () => {
    const groupRideInput = {
      onFront: false,
      sittingIn: true,
      pullOff: () => undefined,
      sitIn: () => undefined,
      pullSeconds: 30,
      pullLength: () => undefined,
      changeTarget: () => undefined,
    };
    const marked = async (props: Partial<Parameters<typeof HudPanel>[0]>): Promise<boolean> => {
      mounted?.unmount();
      mounted = await mount(<HudPanel {...base} {...props} />);
      return (
        mounted.container.querySelector('.oyl-hud')?.hasAttribute('data-oyl-group-ride') ?? false
      );
    };
    expect(await marked({ groupRideInput })).toBe(true);
    expect(await marked({ groupRideInput, layout: focus })).toBe(true);
    // The group's fields gone with no group reading, the pull-off still the ride's.
    expect(await marked({ groupRideInput, groupRide: undefined })).toBe(true);
    expect(await marked({ groupRide: undefined })).toBe(false);
  });

  it('leaves the full arrangement as it was', async () => {
    mounted = await mount(<HudPanel {...base} />);
    expect(mounted.container.querySelector('.oyl-hud__focus')).toBeNull();
    expect(
      mounted.container.querySelector('.oyl-hud')?.getAttribute('data-oyl-hud-arrangement'),
    ).toBe('full');
    expect(labelsIn('.oyl-hud__fields--primary')).toContain('Power');
    expect(labelsIn('.oyl-hud__fields--secondary')).toEqual(
      expect.arrayContaining(['In line', 'Group', 'Draft']),
    );
  });

  it('draws the totals strip where the rider chose it, in either arrangement', async () => {
    mounted = await mount(<HudPanel {...base} layout={{ ...focus, totalsStrip: true }} />);
    expect(mounted.container.querySelector('.oyl-hud__focus-group')).not.toBeNull();
    expect(labelsIn('.oyl-hud__totals')).toEqual([
      'Route',
      'To go',
      'Avg speed',
      'Energy',
      'Climbed',
    ]);
    mounted.unmount();
    mounted = await mount(
      <HudPanel {...base} layout={{ hidden: [], textSize: 'normal', totalsStrip: true }} />,
    );
    expect(labelsIn('.oyl-hud__totals')).toContain('To go');
  });

  it('still keeps the full arrangement and no strip in a lap race', async () => {
    mounted = await mount(
      <HudPanel
        {...base}
        groupRide={undefined}
        lapRace={hudOf(startRace({ laps: 3 }))}
        layout={{ ...focus, totalsStrip: true }}
      />,
    );
    expect(mounted.container.querySelector('.oyl-hud__focus')).toBeNull();
    expect(mounted.container.querySelector('.oyl-hud__totals')).toBeNull();
  });
});
