// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A rider's own draft strength on the ride — #4591: the slider audited, with
 * its name, its value in words, what it says it is, its place in the tab
 * order, and what a change hands up. Where it lands on the stage is a layout
 * claim, `ride-room.browser.spec.ts` §"#4591"'s: jsdom lays nothing out.
 * That it is offered on a group ride in a room and nowhere else, and reaches
 * the room, is `room-wiring.test.tsx`'s, through the real game.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  accessibleName,
  auditAccessibility,
  formatViolations,
  tabbableElements,
} from '../../a11y/audit';
import { mount, type Mounted } from '../../testing/mount';
import { HIDES_ATTRIBUTE } from './controls-reveal';
import {
  DRAFT_STRENGTH_STEP,
  DRAFT_STRENGTH_TEXT,
  DraftStrengthControl,
} from './DraftStrengthControl';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function shown(percent: number, onChange: (percent: number) => void = () => undefined) {
  const element = (
    <main>
      <h1>Ride</h1>
      <DraftStrengthControl percent={percent} onChange={onChange} />
    </main>
  );
  if (mounted === undefined) mounted = await mount(element);
  else await mounted.rerender(element);
  const slider = document.querySelector<HTMLInputElement>('input[type="range"]');
  if (slider === null) throw new Error('no slider was drawn');
  return slider;
}

/** Move the slider as a drag or a key does: the prototype's setter, so React sees a change. */
async function move(slider: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Reflect.set(HTMLInputElement.prototype, 'value', value, slider);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
}

describe('the draft strength slider — #4591', () => {
  it('is a named slider from 0 to 100 that says its value as a percentage, in the tab order', async () => {
    const slider = await shown(100);
    expect(formatViolations(auditAccessibility(document))).toBe('');
    expect(accessibleName(slider)).toBe(DRAFT_STRENGTH_TEXT.label);
    expect(DRAFT_STRENGTH_TEXT.label).toBe('Draft strength');
    expect(slider.min).toBe('0');
    expect(slider.max).toBe('100');
    expect(slider.step).toBe(String(DRAFT_STRENGTH_STEP));
    expect(slider.value).toBe('100');
    expect(slider.getAttribute('aria-valuetext')).toBe('100 %');
    // What it is, read with its name.
    const says = document.getElementById(slider.getAttribute('aria-describedby') ?? '');
    expect(says?.textContent).toBe(DRAFT_STRENGTH_TEXT.describes);
    expect(tabbableElements(document)).toContain(slider);
    // The figure is on the screen in text, never by the thumb's place alone.
    expect(document.querySelector('.oyl-hud__draft-strength-value')?.textContent).toBe('100 %');
    // It hides and comes back with the ride's other controls (#2600).
    expect(slider.closest(`[${HIDES_ATTRIBUTE}]`)).not.toBeNull();
  });

  it('hands every change up as a whole percent, and shows it at once', async () => {
    const changes: number[] = [];
    const slider = await shown(100, (percent) => changes.push(percent));
    await move(slider, '45');
    expect(changes).toEqual([45]);
    // Shown before the ride's next frame hands the strength back down.
    expect(slider.value).toBe('45');
    expect(slider.getAttribute('aria-valuetext')).toBe('45 %');
    expect(document.querySelector('.oyl-hud__draft-strength-value')?.textContent).toBe('45 %');
    await move(slider, '0');
    expect(changes).toEqual([45, 0]);
    expect(slider.getAttribute('aria-valuetext')).toBe('0 %');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('takes the strength in force when that changes under it', async () => {
    const slider = await shown(100);
    await move(slider, '45');
    // The ride's next frame hands the same strength back: nothing moves.
    expect((await shown(45)).value).toBe('45');
    // A strength changed elsewhere replaces the figure held here.
    expect((await shown(80)).value).toBe('80');
    expect(document.querySelector('.oyl-hud__draft-strength-value')?.textContent).toBe('80 %');
  });
});
