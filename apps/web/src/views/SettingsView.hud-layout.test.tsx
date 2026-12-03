// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #2079 on Settings: a rider turns the ride HUD's panels off and chooses a
 * text size, and what is asserted is what a later screen reads back from this
 * device — Settings mounted again, and `readHudLayout`, which is how the next
 * ride reads it (`GameView.test.tsx` §"#2079" holds that the ride does).
 */

import { afterEach, describe, expect, it } from 'vitest';

import { HUD_LAYOUT_STORAGE_KEY, readHudLayout } from '../game/hud/hud-layout-preference';
import {
  RIDE_CHROME_STORAGE_KEY,
  readRideChrome,
  writeRideChrome,
} from '../game/hud/ride-chrome-preference';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { ANNOUNCEMENTS_NOT_KEPT, SettingsView } from './SettingsView';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.removeItem(HUD_LAYOUT_STORAGE_KEY);
  localStorage.removeItem(RIDE_CHROME_STORAGE_KEY);
});

async function settings(store: Pick<Storage, 'getItem' | 'setItem'> = localStorage): Promise<void> {
  mounted?.unmount();
  mounted = await mount(
    <SettingsView
      selection="ride-screen"
      units="metric"
      onUnitsChange={() => undefined}
      onRiderMassChange={() => undefined}
      announcements={store}
    />,
  );
  await settle();
}

function choice(text: string): HTMLInputElement {
  const label = queryAll(document, '.oyl-hud-layout__choice').find((each) =>
    (each.textContent ?? '').trim().startsWith(text),
  );
  const input = label?.querySelector('input');
  if (!(input instanceof HTMLInputElement)) throw new Error(`no HUD layout choice "${text}"`);
  return input;
}

async function press(input: HTMLInputElement): Promise<void> {
  input.click();
  await settle();
}

describe('the Ride HUD panel in Settings — #2079', () => {
  it('turns panels off and chooses a text size, kept on the device and read back', async () => {
    await settings();
    expect(choice('The route').checked).toBe(true);
    expect(choice('Normal').checked).toBe(true);

    await press(choice('The route'));
    await press(choice('A race’s standings'));
    await press(choice('Extra large'));

    // What the next ride reads.
    expect(readHudLayout(localStorage)).toEqual({
      hidden: ['route', 'standings'],
      textSize: 'extra-large',
      arrangement: 'full',
      totalsStrip: false,
      route: 'full',
      power: 'average',
      delivery: 'game',
      climbCallout: true,
    });
    // And Settings, opened again, says the same.
    await settings();
    expect(choice('The route').checked).toBe(false);
    expect(choice('A race’s standings').checked).toBe(false);
    expect(choice('Ride readings').checked).toBe(true);
    expect(choice('Extra large').checked).toBe(true);

    // Turned back on, it is shown again.
    await press(choice('The route'));
    expect(readHudLayout(localStorage).hidden).toEqual(['standings']);
  });

  it('turns a loop’s lap splits off on their own, kept on the device and read back — #2263', async () => {
    await settings();
    expect(choice('Lap splits').checked).toBe(true);
    await press(choice('Lap splits'));
    expect(readHudLayout(localStorage).hidden).toEqual(['laps']);
    await settings();
    expect(choice('Lap splits').checked).toBe(false);
    expect(choice('A race’s standings').checked).toBe(true);
  });

  it('offers no way to hide power, the ride controls or a notice', async () => {
    await settings();
    const offered = queryAll(document, '.oyl-hud-layout__choice').map((each) =>
      (each.textContent ?? '').trim(),
    );
    // Five panels (#2263: the lap splits), three sizes, (#2383) two arrangements, (#2385) two route
    // panels, (#2387) the strip, (#2420) two ways to show power and (#2514)
    // two Delivery layouts, (#2593) the climb callout — none of which hides it —
    // and (#2600) the ride controls' auto-hide, which only hides them until the
    // screen is touched.
    expect(offered).toHaveLength(19);
    for (const word of ['Power', 'Pause', 'notice']) {
      expect(offered.some((each) => each.startsWith(word))).toBe(false);
    }
  });

  it('chooses the focus arrangement, kept on the device beside the other choices — #2383', async () => {
    await settings();
    // Full is the default.
    expect(choice('Full').checked).toBe(true);
    expect(choice('Focus').checked).toBe(false);

    await press(choice('Large'));
    await press(choice('Focus'));

    // What the next ride reads.
    expect(readHudLayout(localStorage)).toEqual({
      hidden: [],
      textSize: 'large',
      arrangement: 'focus',
      totalsStrip: false,
      route: 'full',
      power: 'average',
      delivery: 'game',
      climbCallout: true,
    });
    // And Settings, opened again, says the same.
    await settings();
    expect(choice('Focus').checked).toBe(true);
    expect(choice('Full').checked).toBe(false);
    expect(choice('Large').checked).toBe(true);

    // And back.
    await press(choice('Full'));
    expect(readHudLayout(localStorage).arrangement).toBe('full');
  });

  it('adds the totals strip, off by default and kept on the device — #2387', async () => {
    await settings();
    expect(choice('The ride’s totals').checked).toBe(false);

    await press(choice('Focus'));
    await press(choice('The ride’s totals'));

    // What the next ride reads.
    expect(readHudLayout(localStorage)).toEqual({
      hidden: [],
      textSize: 'normal',
      arrangement: 'focus',
      totalsStrip: true,
      route: 'full',
      power: 'average',
      delivery: 'game',
      climbCallout: true,
    });
    // And Settings, opened again, says the same.
    await settings();
    expect(choice('The ride’s totals').checked).toBe(true);

    // And off again.
    await press(choice('The ride’s totals'));
    expect(readHudLayout(localStorage).totalsStrip).toBe(false);
  });

  it('offers the climb callout, on by default, and keeps it turned off on the device — #2593', async () => {
    await settings();
    expect(choice('A climb callout').checked).toBe(true);

    await press(choice('A climb callout'));
    // What the next ride reads.
    expect(readHudLayout(localStorage).climbCallout).toBe(false);
    // And Settings, opened again, says the same.
    await settings();
    expect(choice('A climb callout').checked).toBe(false);

    // And on again.
    await press(choice('A climb callout'));
    expect(readHudLayout(localStorage).climbCallout).toBe(true);
  });

  it('chooses the compact route panel, kept beside the route turned off — #2385', async () => {
    await settings();
    // The full route panel is the default.
    expect(choice('Height profile and map').checked).toBe(true);
    expect(choice('Compact').checked).toBe(false);

    await press(choice('Compact'));
    // The checkbox that shows the route names no view, so with the compact
    // panel chosen it promises no height profile.
    const show = choice('The route');
    expect(show.closest('label')?.textContent?.trim()).toBe('The route panel');
    expect(show.closest('label')?.textContent).not.toMatch(/height profile/i);
    expect(readHudLayout(localStorage)).toEqual({
      hidden: [],
      textSize: 'normal',
      arrangement: 'full',
      totalsStrip: false,
      route: 'compact',
      power: 'average',
      delivery: 'game',
      climbCallout: true,
    });

    // Turning the route off keeps the choice of how it is drawn, and hides it.
    await press(choice('The route'));
    expect(readHudLayout(localStorage)).toEqual({
      hidden: ['route'],
      textSize: 'normal',
      arrangement: 'full',
      totalsStrip: false,
      route: 'compact',
      power: 'average',
      delivery: 'game',
      climbCallout: true,
    });

    // And Settings, opened again, says the same.
    await settings();
    expect(choice('Compact').checked).toBe(true);
    expect(choice('Height profile and map').checked).toBe(false);
    expect(choice('The route').checked).toBe(false);

    // And back.
    await press(choice('Height profile and map'));
    expect(readHudLayout(localStorage).route).toBe('full');
  });

  it('shows power as a 3-second average by default, and instant once chosen, kept on the device — #2420', async () => {
    await settings();
    // The 3 s average is the default.
    expect(choice('3-second average').checked).toBe(true);
    expect(choice('Instant').checked).toBe(false);
    // One group, named for what it chooses.
    const group = choice('Instant').closest('fieldset');
    expect(group?.querySelector('legend')?.textContent).toBe('Power');
    expect(group?.querySelectorAll('input[type="radio"]')).toHaveLength(2);

    await press(choice('Instant'));

    // What the next ride reads.
    expect(readHudLayout(localStorage)).toEqual({
      hidden: [],
      textSize: 'normal',
      arrangement: 'full',
      totalsStrip: false,
      route: 'full',
      power: 'instant',
      delivery: 'game',
      climbCallout: true,
    });
    // And Settings, opened again (a reload), says the same.
    await settings();
    expect(choice('Instant').checked).toBe(true);
    expect(choice('3-second average').checked).toBe(false);

    // And back.
    await press(choice('3-second average'));
    expect(readHudLayout(localStorage).power).toBe('average');
  });

  it('says so when the device will not keep the choice', async () => {
    await settings({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    await press(choice('Large'));
    expect(document.querySelector('.oyl-hud-layout')?.textContent).toContain(
      ANNOUNCEMENTS_NOT_KEPT,
    );
  });
  it('draws a Delivery round as the game strip by default, and everything once chosen — #2514', async () => {
    await settings();
    expect(readHudLayout(localStorage).delivery).toBe('game');
    expect(choice('The game strip only').checked).toBe(true);
    await press(choice('Everything, as on any ride'));
    expect(readHudLayout(localStorage).delivery).toBe('everything');
    await press(choice('The game strip only'));
    expect(readHudLayout(localStorage).delivery).toBe('game');
  });

  it('turns the ride controls’ auto-hide off, kept on the device beside the collapsed panels — #2600', async () => {
    // A panel the rider collapsed mid-ride, which this choice must not undo.
    writeRideChrome(localStorage, { autoHide: true, collapsed: ['route'] });
    await settings();
    expect(choice('Hide Pause').checked).toBe(true);

    await press(choice('Hide Pause'));

    // What the next ride reads.
    expect(readRideChrome(localStorage)).toEqual({ autoHide: false, collapsed: ['route'] });
    // And the HUD layout is untouched by it.
    expect(localStorage.getItem(HUD_LAYOUT_STORAGE_KEY)).toBeNull();
    await settings();
    expect(choice('Hide Pause').checked).toBe(false);
    await press(choice('Hide Pause'));
    expect(readRideChrome(localStorage).autoHide).toBe(true);
  });
});
