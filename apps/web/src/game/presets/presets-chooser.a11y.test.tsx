// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The built-in preset routes in the stage chooser — #4335, audited inside
 * `test:a11y`, on `circuits-chooser.a11y.test.tsx`'s precedent.
 *
 * Mounted through the real `GameView`, inside the landmark and heading the
 * shell supplies, over synthetic fixture presets (ADR 0112 D-6.4). What is
 * read is what a rider reaches: the presets in their own disclosure, in the
 * same radio group as the rider's routes, in two named lists, opened and
 * chosen by keyboard; the suggested first ride's mark, which its radio is
 * described by; and the credit and its link by name.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watts } from '@onyourleft/domain';

import { auditAccessibility, formatViolations } from '../../a11y/audit';
import { OSM_ATTRIBUTION } from '../../map/basemap';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import { northRoute } from '../route-fixtures-testing';
import { PRESET_ROUTES_TEXT, type PresetCard } from '../StageChooser';
import { fixtureClimbFile, fixtureLoopFile } from './fixture-testing';
import { parsePresetFile } from './preset-file';
import { chooserOrder, presetCards, SUGGESTED_FIRST_PRESET } from './presets';

const OUT: RidableRoute = {
  id: 'out',
  name: 'Out to the coast',
  profile: northRoute(2_000, () => 0),
  attempts: 0,
};

const CARDS: readonly PresetCard[] = chooserOrder([
  parsePresetFile(fixtureClimbFile()),
  parsePresetFile(fixtureLoopFile(SUGGESTED_FIRST_PRESET, 'Fixture Park Loop')),
]).flatMap(presetCards);

function port(routes: readonly RidableRoute[]): GamePort {
  return {
    listRoutes: () => Promise.resolve(routes),
    listPresets: () => Promise.resolve(CARDS),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(220), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
}

let mounted: Mounted | undefined;

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

async function game(routes: readonly RidableRoute[]): Promise<void> {
  mounted = await mount(
    <main>
      <h1>Trainer game</h1>
      <GameView port={port(routes)} />
    </main>,
  );
  await settle();
}

function presets(): HTMLDetailsElement | null {
  return document.querySelector<HTMLDetailsElement>('details.oyl-chooser__presets');
}

function radio(id: string): HTMLInputElement | undefined {
  return queryAll<HTMLInputElement>(document.body, 'input[type="radio"]').find(
    (each) => each.value === id,
  );
}

describe('#4335 — the built-in presets in the chooser', () => {
  it('sit in a disclosure, closed for a rider with routes, opened by keyboard, with no finding', async () => {
    await game([OUT]);
    const summary = presets()?.querySelector('summary');
    expect(summary?.textContent).toBe(PRESET_ROUTES_TEXT.heading);
    expect(presets()?.open).toBe(false);
    expect(formatViolations(auditAccessibility(document))).toBe('');
    if (summary === null || summary === undefined) return;
    await activateWithKeyboard(summary);
    await settle();
    expect(presets()?.open).toBe(true);
    // Two lists, each named by its group.
    const lists = queryAll<HTMLUListElement>(presets() ?? document.body, 'ul[aria-labelledby]');
    expect(
      lists.map(
        (list) => document.getElementById(list.getAttribute('aria-labelledby') ?? '')?.textContent,
      ),
    ).toStrictEqual([PRESET_ROUTES_TEXT.flat, PRESET_ROUTES_TEXT.climbs]);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('are in the same radio group as the rider’s routes, labelled by name, and chosen by keyboard', async () => {
    await game([OUT]);
    const climb = CARDS.find((card) => card.group === 'climb' && card.segmentOf === undefined);
    const preset = radio(climb?.route.id ?? '');
    expect(preset?.name).toBe(radio(OUT.id)?.name);
    expect(document.querySelector(`label[for="${preset?.id ?? ''}"]`)?.textContent).toBe(
      climb?.route.name,
    );
    if (preset === undefined) return;
    await activateWithKeyboard(preset);
    await settle();
    expect(radio(climb?.route.id ?? '')?.checked).toBe(true);
    expect(document.body.textContent).toContain(`Ride ${climb?.route.name ?? ''}`);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('offer the suggested first ride, chosen and described by its mark, with no finding, to a rider with no routes', async () => {
    await game([]);
    expect(presets()?.open).toBe(true);
    const first = radio(`preset:${SUGGESTED_FIRST_PRESET}`);
    expect(first?.checked).toBe(true);
    const described = (first?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain(PRESET_ROUTES_TEXT.suggested);
    const link = queryAll<HTMLAnchorElement>(document.body, 'a').filter(
      (each) => each.textContent === PRESET_ROUTES_TEXT.noRoutes,
    );
    expect(link).toHaveLength(1);
    expect(link[0]?.getAttribute('href')).toBe('#/routes');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('carry the OpenStreetMap credit, and a link to the licence that says where it goes', async () => {
    await game([OUT]);
    const credit = document.querySelector('[data-credit="presets"]');
    expect(credit?.textContent).toContain(OSM_ATTRIBUTION);
    const link = credit?.querySelector('a');
    expect(link?.textContent).toBe(PRESET_ROUTES_TEXT.licence);
    expect(link?.getAttribute('href')).toBe('#/about/credits');
  });
});
