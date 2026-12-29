// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { PANEL_TABS_MEDIA } from '../../../src/game/hud/panel-tabs';
import { parseTutorialArgs, SHAPES, tutorialName } from './tutorial-args';

const refused = (...argv: string[]): string => {
  const parsed = parseTutorialArgs(argv);
  return parsed.ok ? 'taken' : parsed.message;
};

describe('tutorial’s arguments — #5009', () => {
  it('films a tablet at 30 frames a second where it is not told', () => {
    expect(parseTutorialArgs(['--', '--script', 'sample'])).toMatchObject({
      ok: true,
      script: { id: 'sample' },
      request: { shape: 'tablet', fps: 30 },
      out: undefined,
    });
  });

  it('takes a phone, a rate and a place', () => {
    expect(
      parseTutorialArgs(['--script', 'sample', '--shape', 'phone', '--fps', '10', '--out', 'x']),
    ).toMatchObject({ ok: true, request: { shape: 'phone', fps: 10 }, out: 'x' });
  });

  it('refuses what it does not know, by what is wrong', () => {
    expect(refused()).toMatch(
      /--script is one of connect, first-ride, no-power, ride-screen, workouts, sample,/u,
    );
    expect(refused('--script', 'toString')).toMatch(/--script is one of/u);
    expect(refused('--script', 'sample', '--shape', 'watch')).toMatch(/tablet, phone, not watch/u);
    expect(refused('--script', 'sample', '--fps', '0')).toMatch(/--fps/u);
    expect(refused('--script', 'sample', '--fps', '2.5')).toMatch(/--fps/u);
    expect(refused('--script', 'sample', '--script', 'sample')).toMatch(/given twice/u);
    expect(refused('--script')).toMatch(/needs a value/u);
    expect(refused('--voice', 'x')).toMatch(/no option --voice/u);
  });

  it('films a tablet sideways and a phone upright, whole pages of whole pixels', () => {
    expect(SHAPES.tablet.width).toBeGreaterThan(SHAPES.tablet.height);
    expect(SHAPES.phone.width).toBeLessThan(SHAPES.phone.height);
    for (const { width, height, ratio } of Object.values(SHAPES)) {
      expect([width / ratio, height / ratio].every(Number.isInteger)).toBe(true);
    }
  });

  it('has a larger tablet whose page a panel tucks away on, which the usual one’s does not — #5011', () => {
    const { width, height, ratio, larger } = SHAPES.tablet;
    expect([width / larger, height / larger].every(Number.isInteger)).toBe(true);
    const least = Number(/min-height: (\d+)rem/u.exec(PANEL_TABS_MEDIA)?.[1]) * 16;
    expect(height / larger).toBeGreaterThanOrEqual(least);
    expect(height / ratio).toBeLessThan(least);
  });

  it('names a file for what it is of', () => {
    expect(tutorialName('sample', { shape: 'phone', fps: 30 }, '.srt')).toBe(
      'sample-phone-30fps.srt',
    );
  });
});
