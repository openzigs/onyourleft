// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A group ride on the HUD — #3305 (ADR 0101 D-5): the role strip and the cue
 * line, rendered by the HUD the game mounts and read back the way a screen
 * reader reads them. The strip is two readings in the HUD's description list,
 * each its term then its definition; the cue line is one labelled notice; and
 * **the HUD keeps exactly one live region**, which is the announcer's.
 * Audited at each state and at each HUD text size.
 *
 * ⚠️ What it cannot see: jsdom lays nothing out. Whether the strip and the
 * line fit at large text on a tablet-shaped viewport is measured in the
 * pinned Chromium, `browser/lap-race-hud.browser.spec.ts` §"#3305"; what is
 * held here is that the large sizes change no role, no name and no word.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { JSX } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  CUE_CORRECTION_KINDS,
  CUE_KINDS,
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { auditAccessibility, formatViolations } from '../../a11y/audit';
import { AA_TEXT, contrastRatio } from '../../design/contrast';
import { paletteColours, THEMES } from '../../design/tokens';
import { mount, type Mounted } from '../../testing/mount';
import { atStartLine } from '../simulation';

import {
  GROUP_RIDE_AHEAD_SENTENCE,
  GROUP_RIDE_CUE_TEXT,
  GROUP_RIDE_MARK_TEXT,
  GROUP_RIDE_WALKTHROUGH_TEXT,
  type GroupRideHud,
  type WalkthroughLine,
} from './group-ride-hud';
import { GROUP_RIDE_CUE_CLASS, groupCueNotice } from './GroupRideCue';
import { FOCUS_NAMES } from './HudCore';
import {
  DEFAULT_HUD_LAYOUT,
  HUD_TEXT_SIZES,
  type HudArrangement,
  type HudTextSize,
} from './hud-layout-preference';
import { HudPanel } from './HudPanel';

const themeCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'design', 'theme.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** Each value `property` is declared with in the rules whose selector list names `selector`. */
function declared(selector: string, property: string): (string | undefined)[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const values: (string | undefined)[] = [];
  for (const match of themeCss.matchAll(new RegExp(`${escaped}(?=\\s*[,{])`, 'g'))) {
    const opened = themeCss.indexOf('{', match.index);
    const closed = themeCss.indexOf('}', opened);
    const block = themeCss.slice(opened + 1, closed);
    for (const found of block.matchAll(new RegExp(`(?:^|;|\\s)${property}:\\s*([^;]+);`, 'g'))) {
      values.push(found[1]?.trim());
    }
  }
  return values;
}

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

const PROFILE = route();

const ON_A_WHEEL: GroupRideHud = {
  place: 3,
  of: 6,
  gapMetres: 1.2,
  pullLeftSeconds: undefined,
  groupSpeed: 31 / 3.6,
  targetSpeed: 30 / 3.6,
  live: true,
};
const ON_THE_FRONT: GroupRideHud = {
  ...ON_A_WHEEL,
  place: 1,
  gapMetres: undefined,
  pullLeftSeconds: 24,
};
const NO_POWER: GroupRideHud = { ...ON_A_WHEEL, live: false };

function panel(
  strip: GroupRideHud,
  cue: string | undefined,
  textSize: HudTextSize = 'normal',
  announcement = '',
  arrangement: HudArrangement = 'full',
): JSX.Element {
  return (
    <main>
      <h1>Ride</h1>
      <HudPanel
        profile={PROFILE}
        state={atStartLine(PROFILE)}
        cadence={{ value: 88, live: true }}
        heartRate={{ value: 150, live: true }}
        onPause={() => undefined}
        onEnd={() => undefined}
        paused={false}
        announcement={announcement}
        layout={{ ...DEFAULT_HUD_LAYOUT, textSize, arrangement }}
        groupRide={strip}
        notices={[groupCueNotice(cue)]}
      />
    </main>
  );
}

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The reading labelled `label`: its element in the HUD's description list. */
function reading(label: string): Element | undefined {
  return [...document.querySelectorAll('.oyl-hud__field')].find(
    (each) => text(each.querySelector('dt')) === label,
  );
}

/** The reading as a screen reader hears it: its term, then its definition. */
function heard(label: string): string {
  const found = reading(label);
  return `${text(found?.querySelector('dt'))} ${text(found?.querySelector('dd'))}`;
}

describe('the role strip, as a screen reader reads it — #3305', () => {
  it('is two readings in the HUD’s description list, each a term and its definition', async () => {
    mounted = await mount(panel(ON_A_WHEEL, undefined));
    for (const label of ['In line', 'Group']) {
      const found = reading(label);
      expect(found, label).toBeDefined();
      expect(found?.closest('dl'), label).not.toBeNull();
      expect(found?.querySelectorAll('dt'), label).toHaveLength(1);
      expect(found?.querySelectorAll('dd'), label).toHaveLength(1);
    }
    expect(heard('In line')).toBe('In line 3 of 6 Gap 1.2 m');
    expect(heard('Group')).toBe('Group 31 km/h Target average 30');
    // The strip is not live: the countdown and the gap never interrupt.
    for (const label of ['In line', 'Group']) {
      expect(reading(label)?.closest('[role="status"], [aria-live]')).toBeNull();
    }
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('reads the pull’s countdown inside the place’s own definition, on the front', async () => {
    mounted = await mount(panel(ON_THE_FRONT, undefined));
    expect(heard('In line')).toBe('In line 1 of 6 Pull 24 s');
    expect(reading('In line')?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it.each(CUE_CORRECTION_KINDS)(
    'a quiet mark for %s (#3446): words in the Group reading’s own definition, not live, and the HUD audits clean',
    async (kind) => {
      mounted = await mount(panel({ ...ON_A_WHEEL, mark: kind }, undefined));
      expect(heard('Group')).toBe(`Group 31 km/h ${GROUP_RIDE_MARK_TEXT[kind]}`);
      expect(reading('Group')?.closest('[role="status"], [aria-live]')).toBeNull();
      expect(formatViolations(auditAccessibility(document))).toBe('');
    },
  );

  it('held for the rider (#3421, #3632): Waiting for you off the back and Riding at your pace on the wheel, each in the Group reading’s own definition, not live, and the HUD audits clean', async () => {
    mounted = await mount(panel({ ...ON_A_WHEEL, waiting: true }, undefined));
    expect(heard('Group')).toBe('Group Waiting for you');
    expect(reading('Group')?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
    mounted.unmount();
    mounted = await mount(panel({ ...ON_A_WHEEL, pacing: true }, undefined));
    expect(heard('Group')).toBe('Group 31 km/h Riding at your pace');
    expect(reading('Group')?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('#3655: the turn ahead is heard in words in the place’s own definition, not live, and audits clean', async () => {
    const ahead: GroupRideHud = {
      ...ON_A_WHEEL,
      place: 4,
      of: 8,
      frontIn: { riders: 3, seconds: 82 },
    };
    mounted = await mount(panel(ahead, undefined));
    const found = reading('In line');
    // What is drawn is hidden from the accessibility tree; the words are in the same `dd`.
    const drawn = found?.querySelector('.oyl-hud__detail');
    expect(text(drawn)).toBe('Front in 3 riders · ~80 s');
    expect(drawn?.getAttribute('aria-hidden')).toBe('true');
    const said = [...(found?.querySelectorAll('dd .oyl-visually-hidden') ?? [])].map(text);
    expect(said).toEqual(['Front in 3 riders, about 80 seconds']);
    const tree = found?.querySelector('dd')?.cloneNode(true) as Element;
    for (const hidden of tree.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    expect(text(tree)).toBe('4 of 8 Front in 3 riders, about 80 seconds');
    expect(found?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(document.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
    expect(formatViolations(auditAccessibility(document))).toBe('');
    // With one rider ahead.
    await mounted.rerender(
      panel({ ...ahead, place: 2, frontIn: { riders: 1, seconds: 21 } }, undefined),
    );
    expect(text(reading('In line')?.querySelector('.oyl-hud__detail'))).toBe("You're next · ~20 s");
    expect(text(reading('In line')?.querySelector('dd .oyl-visually-hidden'))).toBe(
      "You're next, about 20 seconds",
    );
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it.each(HUD_TEXT_SIZES)(
    '#3655: at %s text the turn ahead and the line-up cue read the same, and audit clean',
    async (size) => {
      const ahead: GroupRideHud = {
        ...ON_A_WHEEL,
        place: 8,
        of: 8,
        frontIn: { riders: 7, seconds: 115 },
      };
      const cue = GROUP_RIDE_CUE_TEXT['line-up'];
      mounted = await mount(panel(ahead, cue, size, cue));
      expect(text(reading('In line')?.querySelector('.oyl-hud__detail'))).toBe(
        'Front in 7 riders · ~115 s',
      );
      expect(text(document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`))).toContain(
        'Line moving up: you are third.',
      );
      // Said by the announcer's one region, and by nothing else.
      const live = [...document.querySelectorAll('[role="status"], [aria-live]')];
      expect(live).toHaveLength(1);
      expect(text(live[0])).toBe(cue);
      expect(formatViolations(auditAccessibility(document))).toBe('');
    },
  );

  it('says the sensor is lost in words, beside the dash, with no power reading', async () => {
    mounted = await mount(panel(NO_POWER, undefined));
    expect(heard('In line')).toBe('In line — of 6 Sensor lost');
    expect(heard('Group')).toBe('Group — km/h Target average 30 Sensor lost');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });
});

describe('a rider off the front of the line, as a screen reader reads it — #3493', () => {
  const AHEAD: GroupRideHud = { ...ON_A_WHEEL, place: 6, gapMetres: undefined, ahead: true };

  it('reads Ahead as the place’s definition, never a seat, and the cue line’s sentence; audits clean', async () => {
    mounted = await mount(panel(AHEAD, GROUP_RIDE_AHEAD_SENTENCE));
    expect(heard('In line')).toBe('In line Ahead');
    expect(reading('In line')?.closest('[role="status"], [aria-live]')).toBeNull();
    const line = document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`);
    expect(text(line)).toContain(GROUP_RIDE_AHEAD_SENTENCE);
    expect(line?.closest('[aria-live]')).toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('in Quiet too: the field is In line, Ahead, and never Ahead twice', async () => {
    mounted = await mount(
      panel(
        { ...AHEAD, quiet: { role: 'off-the-front', cue: undefined } },
        GROUP_RIDE_AHEAD_SENTENCE,
      ),
    );
    expect(heard('In line')).toBe('In line Ahead');
    expect(reading('Ahead')).toBeUndefined();
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });
});

describe('the cue line, as a screen reader reads it — #3305', () => {
  it.each(CUE_KINDS)(
    '%s: one labelled notice, not live, and the HUD audits clean',
    async (kind) => {
      mounted = await mount(panel(ON_A_WHEEL, GROUP_RIDE_CUE_TEXT[kind]));
      const line = document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`);
      // Its label is text, so the notice names itself without a tint or a glyph.
      expect(text(line?.querySelector('.oyl-status__label'))).toBe('Group ride:');
      expect(text(line)).toContain(`Group ride: ${GROUP_RIDE_CUE_TEXT[kind]}`);
      expect(line?.querySelector('.oyl-status__glyph')?.getAttribute('aria-hidden')).toBe('true');
      expect(line?.closest('[role="status"], [aria-live]')).toBeNull();
      // The HUD's one live region is the announcer's, with the line on it.
      const live = document.querySelectorAll('[role="status"], [aria-live]');
      expect(live).toHaveLength(1);
      expect(live[0]?.getAttribute('data-oyl-announcer')).toBe('hud');
      expect(formatViolations(auditAccessibility(document))).toBe('');
    },
  );

  it('is said by the announcer’s region and by nothing else', async () => {
    const sentence = GROUP_RIDE_CUE_TEXT['pull-off'];
    mounted = await mount(panel(ON_THE_FRONT, sentence, 'normal', sentence));
    const region = document.querySelector('[data-oyl-announcer="hud"]');
    expect(region?.getAttribute('role')).toBe('status');
    expect(text(region)).toBe(sentence);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });
});

describe('the first-ride walkthrough on the cue line, as a screen reader reads it — #3425', () => {
  it.each(Object.keys(GROUP_RIDE_WALKTHROUGH_TEXT) as WalkthroughLine[])(
    '%s: the same labelled notice a cue is, not live, and the HUD audits clean, at the largest text too',
    async (line) => {
      const sentence = GROUP_RIDE_WALKTHROUGH_TEXT[line];
      for (const size of ['normal', HUD_TEXT_SIZES.at(-1) ?? 'normal'] as const) {
        mounted?.unmount();
        mounted = await mount(panel(ON_A_WHEEL, sentence, size));
        const notice = document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`);
        expect(text(notice)).toContain(`Group ride: ${sentence}`);
        expect(notice?.closest('[role="status"], [aria-live]')).toBeNull();
        expect(document.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
        expect(formatViolations(auditAccessibility(document))).toBe('');
      }
    },
  );
});

describe('at each HUD text size, the tablet’s large sizes included — #3305', () => {
  it.each(HUD_TEXT_SIZES)(
    '%s text: the same roles, names and words, and a clean audit',
    async (size) => {
      const longest = [...CUE_KINDS]
        .map((kind) => GROUP_RIDE_CUE_TEXT[kind])
        .sort((a, b) => b.length - a.length)[0] as string;
      mounted = await mount(panel(ON_THE_FRONT, longest, size));
      expect(document.querySelector('[data-oyl-hud-text]')?.getAttribute('data-oyl-hud-text')).toBe(
        size,
      );
      expect(heard('In line')).toBe('In line 1 of 6 Pull 24 s');
      expect(heard('Group')).toBe('Group 31 km/h Target average 30');
      expect(text(document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`))).toContain(longest);
      expect(document.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
      expect(formatViolations(auditAccessibility(document))).toBe('');
    },
  );
});

/**
 * #3495: with the focus arrangement chosen, a group ride keeps it, and the
 * strip's two fields are a list of their own inside the readout, named as
 * the readout's other two are — read the same way, at every text size.
 */
describe('the role strip inside the focus readout — #3495', () => {
  const states = [
    ['on a wheel', ON_A_WHEEL, 'In line 3 of 6 Gap 1.2 m', 'Group 31 km/h Target average 30'],
    ['on the front', ON_THE_FRONT, 'In line 1 of 6 Pull 24 s', 'Group 31 km/h Target average 30'],
    [
      'with no power reading',
      NO_POWER,
      'In line — of 6 Sensor lost',
      'Group — km/h Target average 30 Sensor lost',
    ],
  ] as const;
  for (const size of HUD_TEXT_SIZES) {
    it.each(states)(
      `%s, ${size} text: two readings in the readout's named list, and a clean audit`,
      async (_state, strip, line, group) => {
        mounted = await mount(panel(strip, GROUP_RIDE_CUE_TEXT['pull-off'], size, '', 'focus'));
        const list = document.querySelector('.oyl-hud__focus dl.oyl-hud__focus-group');
        expect(list?.getAttribute('aria-label')).toBe(FOCUS_NAMES.group);
        for (const label of ['In line', 'Group']) {
          const found = reading(label);
          expect(found?.closest('dl'), label).toBe(list);
          expect(found?.querySelectorAll('dt'), label).toHaveLength(1);
          expect(found?.querySelectorAll('dd'), label).toHaveLength(1);
          expect(found?.closest('[role="status"], [aria-live]'), label).toBeNull();
        }
        expect(heard('In line')).toBe(line);
        expect(heard('Group')).toBe(group);
        // Neither tier is drawn: the readout is the arrangement.
        expect(document.querySelector('.oyl-hud__fields--secondary')).toBeNull();
        expect(document.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
        expect(formatViolations(auditAccessibility(document))).toBe('');
      },
    );
  }
});

describe('the colours are the tokens’ declared pairs — #3305', () => {
  it('the strip is the HUD’s ink on its surface and the line an information notice’s pair, AA in every theme', () => {
    // No colour of the group ride's own: the fields are HUD fields, and the
    // line is the information tone's pair, drawn larger as the pacer's is.
    expect(themeCss).not.toMatch(/group-ride[^{]*\{[^}]*\bcolor:/);
    expect(declared('.oyl-hud__notices .oyl-status.oyl-hud__pacer-say', 'color')).toEqual([]);
    expect(declared('.oyl-hud__notices .oyl-status.oyl-hud__pacer-say', 'background')).toEqual([]);
    expect(declared('.oyl-hud__panel', 'background')).toEqual(['var(--oyl-color-hud-surface)']);
    for (const theme of THEMES) {
      const palette = paletteColours(theme);
      expect(contrastRatio(palette.hudInk, palette.hudSurface), theme).toBeGreaterThanOrEqual(
        AA_TEXT,
      );
      expect(contrastRatio(palette.infoInk, palette.infoSurface), theme).toBeGreaterThanOrEqual(
        AA_TEXT,
      );
    }
  });

  it('the line is drawn under the information tone, whose pair that is', async () => {
    mounted = await mount(panel(ON_A_WHEEL, GROUP_RIDE_CUE_TEXT['next-up']));
    const line = document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`);
    expect(line?.classList.contains('oyl-status--info')).toBe(true);
  });
});
