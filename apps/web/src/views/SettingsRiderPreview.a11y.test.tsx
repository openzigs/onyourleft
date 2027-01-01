// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Settings → You with its picture of the rider — #5170, in the real shell at
 * the real route. The renderer is stood in for: what it draws is held in
 * `game/rider-preview.test.ts` and `game/realistic-textures.test.ts`, and what
 * a screen of it looks like in `browser/rider-preview.browser.spec.ts`. Here
 * is when it is asked for, what it is told, and what the page says.
 */

import {
  athleteId as toAthleteId,
  type AthleteRecord,
  type BicyclePaint,
  type KitColour,
} from '@onyourleft/store';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  RiderPreviewChoice,
  RiderPreviewPicture,
  RiderPreviewWorld,
} from '../game/rider-preview';
import { PREVIEW_FIRST_TURN, PREVIEW_TURN_STEP } from '../game/rider-preview';
import { auditAccessibility, formatViolations } from '../a11y/audit';
import { idleSnapshot, ridingSnapshot, stubRideController } from '../ride/testing';
import { AppShell } from '../shell/AppShell';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { RIDER_PREVIEW_WORDS as WORDS } from './settings/RiderPreview';

const renderer = vi.hoisted(() => ({
  imported: 0,
  made: [] as {
    readonly world: string;
    readonly shown: unknown[];
    readonly turns: number[];
    destroyed: number;
  }[],
  /** What a picture answers it was drawn in, or `none` for a device with no graphics context. */
  answers: undefined as 'realistic' | 'stylised' | 'none' | undefined,
  /** What the next pictures are told, one a choice, in place of `answers`. */
  told: [] as Promise<'realistic' | 'stylised' | undefined>[],
}));

vi.mock('../game/three-renderer', () => {
  renderer.imported += 1;
  return {
    createRiderPreview: (
      _canvas: HTMLCanvasElement,
      world: RiderPreviewWorld,
    ): RiderPreviewPicture | undefined => {
      const { answers } = renderer;
      if (answers === 'none') return undefined;
      const made = { world, shown: [] as unknown[], turns: [] as number[], destroyed: 0 };
      renderer.made.push(made);
      return {
        show: (choice: RiderPreviewChoice) => {
          made.shown.push(choice);
          return renderer.told.shift() ?? Promise.resolve(answers ?? world);
        },
        turnTo: (radians) => void made.turns.push(radians),
        resize: () => undefined,
        destroy: () => {
          made.destroyed += 1;
        },
      };
    },
  };
});

/** The observers a page made, whose element is out of view until {@link comeIntoView}. */
let watching: { readonly tell: (seen: boolean) => void; live: boolean }[] = [];

class FakeIntersectionObserver {
  readonly #entry: { readonly tell: (seen: boolean) => void; live: boolean };
  constructor(callback: (entries: { readonly isIntersecting: boolean }[]) => void) {
    this.#entry = {
      live: true,
      tell: (seen) => {
        callback([{ isIntersecting: seen }]);
      },
    };
    watching.push(this.#entry);
  }
  observe(): void {
    /* Nothing is laid out here: the test says when. */
  }
  disconnect(): void {
    this.#entry.live = false;
  }
}

async function comeIntoView(seen = true): Promise<void> {
  await act(async () => {
    for (const each of watching) if (each.live) each.tell(seen);
    await Promise.resolve();
  });
  await vi.waitFor(async () => {
    await settle();
    if (seen) expect(document.body.textContent).not.toContain(WORDS.loading);
  });
}

const OWNER = toAthleteId('athlete-a');
const saved = (over: Partial<AthleteRecord>): Promise<AthleteRecord> =>
  Promise.resolve({ id: OWNER, displayName: 'You', createdAt: 0 as never, ...over });

let refuses = false;
let mounted: Mounted | undefined;

async function open(ride?: ReturnType<typeof idleSnapshot>): Promise<void> {
  globalThis.location.hash = '#/settings/selected/you';
  mounted = await mount(
    <AppShell
      capabilities={{ bluetooth: undefined, secureContext: true }}
      rideController={ride === undefined ? undefined : stubRideController(ride).controller}
      athleteKit={{
        athleteId: OWNER,
        store: {
          setAthleteKitColour: (_id: unknown, kitColour: KitColour) =>
            refuses ? Promise.reject(new Error('the store is full')) : saved({ kitColour }),
        },
      }}
      athleteBicycle={{
        athleteId: OWNER,
        store: {
          setAthleteBicyclePaint: (_id: unknown, bicyclePaint: BicyclePaint) =>
            saved({ bicyclePaint }),
        },
      }}
    />,
  );
  await settle();
}

function inShell(): void {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
}

function button(name: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document.body, 'button').find(
    (each) => each.textContent === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
}

async function choose(value: string): Promise<void> {
  await act(async () => {
    document.querySelector<HTMLInputElement>(`input[value="${value}"]`)?.click();
    await Promise.resolve();
  });
  await settle();
}

/**
 * Whether a rider is told that the realistic files could not be had. A hidden
 * copy of the words holds their room from the start, and is not telling.
 */
function saysNotLoaded(): boolean {
  const notes = queryAll(document.body, '.oyl-rider-look p').filter((each) =>
    each.textContent.includes(WORDS.notLoaded),
  );
  const shown = notes.filter((each) => getComputedStyle(each).visibility === 'visible');
  expect(shown.length, 'said twice').toBeLessThan(2);
  expect(notes.filter((each) => each.closest('[aria-hidden="true"]') === null)).toEqual(shown);
  return shown.length === 1;
}

/** What the live regions of the picture hold. */
const announced = (): string =>
  queryAll(document.body, '.oyl-rider-look__picture [role="status"]')
    .map((each) => each.textContent)
    .join('');

/** The picture's accessible description, by the id its canvas names. */
function description(): string | null | undefined {
  const canvas = document.querySelector('canvas[role="img"]');
  return document.getElementById(canvas?.getAttribute('aria-labelledby') ?? '')?.textContent;
}

function expectClean(where: string): void {
  const violations = auditAccessibility(document);
  expect(violations.length === 0 ? '' : `${where}\n${formatViolations(violations)}`).toBe('');
}

beforeEach(() => {
  renderer.made.length = 0;
  renderer.answers = undefined;
  renderer.told.length = 0;
  watching = [];
  refuses = false;
  localStorage.clear();
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {
        /* Nothing is laid out here. */
      }
      disconnect(): void {
        /* Nothing was observed. */
      }
    },
  );
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
  vi.unstubAllGlobals();
});

describe('the rider in Settings — #5170', () => {
  // First, while this file has asked for no picture yet.
  it('asks for no renderer until the picture comes into view', async () => {
    await open();
    await comeIntoView(false);
    expect(renderer.imported).toBe(0);
    expect(document.body.textContent).toContain(WORDS.loading);
    expectClean('Settings, before the picture');
    await comeIntoView();
    expect(renderer.imported).toBe(1);
    expect(renderer.made).toHaveLength(1);
  });

  it.each(['a browser', 'an installed app'])(
    'describes the rider, kit and bicycle in words, and draws what each choice saved, in %s',
    async (where) => {
      if (where === 'an installed app') inShell();
      await open();
      await comeIntoView();
      const picture = renderer.made[0];
      expect(picture?.world).toBe('realistic');
      expect(description()).toBe(
        'Male rider. Kit: Teal, the On Your Left house kit. Road bike: Green and white.',
      );
      await choose('purple');
      await choose('black-green');
      expect(picture?.shown.at(-1)).toEqual({
        body: undefined,
        kit: 'purple',
        paint: 'black-green',
      });
      expect(description()).toBe('Male rider. Kit: Purple. Road bike: Carbon black.');
      expect(renderer.made, 'one picture, redrawn').toHaveLength(1);
      expectClean('Settings, with the picture');
    },
  );

  it('stands beside the rider, the kit and the bicycle together, and the calorie estimate comes after', async () => {
    await open();
    const headings = queryAll(document.body, 'h3, h2').map((each) => each.textContent);
    const from = headings.indexOf('Your rider');
    expect(headings.slice(from, from + 4)).toEqual([
      'Your rider',
      'Your kit',
      'Your bicycle',
      'Calorie estimate from heart rate',
    ]);
    const beside = queryAll(document.body, '.oyl-rider-look h3, .oyl-rider-look h2');
    expect(beside.map((each) => each.textContent)).toEqual(headings.slice(from, from + 3));
  });

  it('keeps what was saved when the store refuses a choice', async () => {
    await open();
    await comeIntoView();
    refuses = true;
    const before = renderer.made[0]?.shown.length;
    await choose('purple');
    expect(document.body.textContent).toContain('the store is full');
    expect(renderer.made[0]?.shown).toHaveLength(before ?? -1);
    expect(description()).toContain('Teal');
  });

  it('turns the rider with two named buttons and by dragging, and never by itself', async () => {
    await open();
    await comeIntoView();
    const turns = renderer.made[0]?.turns ?? [];
    expect(turns).toEqual([PREVIEW_FIRST_TURN]);
    act(() => button(WORDS.turnRight).click());
    expect(turns.at(-1)).toBeCloseTo(PREVIEW_FIRST_TURN + PREVIEW_TURN_STEP);
    act(() => button(WORDS.turnLeft).click());
    act(() => button(WORDS.turnLeft).click());
    expect(turns.at(-1)).toBeCloseTo(PREVIEW_FIRST_TURN - PREVIEW_TURN_STEP);

    const canvas = document.querySelector('canvas');
    if (canvas === null) throw new Error('no picture');
    canvas.setPointerCapture = () => undefined;
    Object.defineProperty(canvas, 'clientWidth', { value: 300 });
    const pointer = (type: string, clientX: number, pointerId = 1): void => {
      const event = new MouseEvent(type, { bubbles: true, clientX });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      act(() => void canvas.dispatchEvent(event));
    };
    const from = turns.at(-1) ?? 0;
    const count = turns.length;
    pointer('pointermove', 10);
    expect(turns, 'a finger that is not down').toHaveLength(count);
    pointer('pointerdown', 100);
    pointer('pointermove', 250, 2);
    expect(turns, 'another finger').toHaveLength(count);
    pointer('pointermove', 250);
    expect(turns.at(-1)).toBeCloseTo(from + Math.PI / 2);
    pointer('pointerup', 250);
    pointer('pointermove', 0);
    expect(turns).toHaveLength(count + 1);
  });

  it('has its buttons and its note before the picture is there, and keeps a turn asked for then', async () => {
    await open({ ...ridingSnapshot(), phase: 'paused' });
    expect(document.body.textContent).toContain(WORDS.loading);
    expect(document.body.textContent).toContain(WORDS.riding);
    act(() => button(WORDS.turnRight).click());
    await comeIntoView();
    expect(renderer.made[0]?.turns).toEqual([PREVIEW_FIRST_TURN + PREVIEW_TURN_STEP]);
  });

  it('hands focus from a turn button to the reason when there is no picture, once', async () => {
    renderer.answers = 'none';
    await open();
    act(() => button(WORDS.turnRight).focus());
    await comeIntoView();
    const on = document.activeElement;
    // Not the body, which holds the sentence too and is where lost focus falls.
    expect(on).not.toBe(document.body);
    expect(on?.textContent).toBe(`iNote: ${WORDS.none}`);
    const live = queryAll(document.body, '[role="status"], [role="alert"], [aria-live]');
    expect(live.filter((each) => each.textContent.includes(WORDS.none))).toEqual([]);
    expectClean('Settings, with focus on the reason');
    // Chosen since: it is not taken back.
    const other = document.querySelector<HTMLElement>('input[value="green"]');
    act(() => other?.focus());
    await choose('purple');
    expect(other).not.toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it('leaves focus where it is when there is no picture and it was not on a turn button', async () => {
    renderer.answers = 'none';
    await open();
    const other = document.querySelector<HTMLElement>('input[value="green"]');
    act(() => other?.focus());
    await comeIntoView();
    expect(document.body.textContent).toContain(WORDS.none);
    expect(document.activeElement).toBe(other);
  });

  it('leaves focus where a rider took it between the loss of the picture and its going', async () => {
    await open();
    await comeIntoView();
    act(() => button(WORDS.turnRight).focus());
    const other = document.querySelector<HTMLElement>('input[value="green"]');
    act(() => {
      document.querySelector('canvas')?.dispatchEvent(new Event('webglcontextlost'));
      expect(button(WORDS.turnRight), 'not gone yet').toBe(document.activeElement);
      other?.focus();
    });
    expect(document.body.textContent).toContain(WORDS.none);
    expect(other).not.toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it('gives the picture up when the screen is left', async () => {
    await open();
    await comeIntoView();
    expect(renderer.made[0]?.destroyed).toBe(0);
    await act(async () => {
      globalThis.location.hash = '#/settings/selected/maps';
      globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
      await Promise.resolve();
    });
    await settle();
    expect(document.querySelector('canvas')).toBeNull();
    expect(renderer.made[0]?.destroyed).toBe(1);
  });

  it('is the realistic rider in a browser, with nothing more to say — #5305', async () => {
    await open(idleSnapshot());
    await comeIntoView();
    expect(renderer.made[0]?.world).toBe('realistic');
    expect(document.querySelector('.oyl-rider-look__note')).toBeNull();
    expect(saysNotLoaded()).toBe(false);
    expectClean('Settings, in a browser');
  });

  it.each(['recording', 'paused'] as const)(
    'asks for no realistic rider in a browser while a ride is %s, and says why — #5305',
    async (phase) => {
      await open({ ...ridingSnapshot(), phase });
      await comeIntoView();
      expect(renderer.made[0]?.world).toBe('stylised');
      expect(document.body.textContent).toContain(WORDS.riding);
      expectClean('Settings, during a ride');
    },
  );

  it('is the realistic rider in an installed app during a ride, whose files are inside it', async () => {
    inShell();
    await open(ridingSnapshot());
    await comeIntoView();
    expect(renderer.made[0]?.world).toBe('realistic');
  });

  it.each(['a browser', 'an installed app'])(
    'draws the standard rider for a rider who turned the realistic world off, in %s',
    async (where) => {
      if (where === 'an installed app') inShell();
      localStorage.setItem('oyl.game.realisticWorld.v1', 'off');
      await open();
      await comeIntoView();
      expect(renderer.made[0]?.world).toBe('stylised');
      expect(document.body.textContent).toContain(WORDS.standard);
    },
  );

  it('says nothing has failed while a choice made over the first is still loading', async () => {
    inShell();
    let ready: (world: 'realistic') => void = () => undefined;
    renderer.told.push(
      Promise.resolve(undefined),
      new Promise((resolve) => {
        ready = resolve;
      }),
    );
    await open();
    await act(async () => {
      for (const each of watching) if (each.live) each.tell(true);
      await vi.waitFor(() => {
        expect(renderer.made[0]?.shown).toHaveLength(1);
      });
    });
    await choose('black-green');
    expect(renderer.made[0]?.shown).toHaveLength(2);
    expect(document.body.textContent).toContain(WORDS.loading);
    expect(saysNotLoaded()).toBe(false);
    await act(async () => {
      ready('realistic');
      await Promise.resolve();
    });
    expect(document.body.textContent).not.toContain(WORDS.loading);
    expect(saysNotLoaded()).toBe(false);
  });

  it('gives up a picture that is ready only after the screen is left', async () => {
    await open();
    act(() => {
      for (const each of watching) if (each.live) each.tell(true);
    });
    // Asked for, and not here yet.
    expect(renderer.made).toHaveLength(0);
    mounted?.unmount();
    mounted = undefined;
    await vi.waitFor(() => {
      expect(renderer.made).toHaveLength(1);
      expect(renderer.made[0]?.destroyed).toBe(1);
    });
    expect(renderer.made[0]?.shown).toEqual([]);
  });

  it('says so when the realistic rider could not be loaded', async () => {
    inShell();
    renderer.answers = 'stylised';
    await open();
    await comeIntoView();
    expect(renderer.made[0]?.world).toBe('realistic');
    expect(saysNotLoaded()).toBe(true);
    expect(announced(), 'it was there as the page opened').toBe('');
    // Nor for a choice after it, which did not bring it.
    await choose('purple');
    expect(saysNotLoaded()).toBe(true);
    expect(announced()).toBe('');
    expectClean('Settings, with the realistic rider not loaded');
  });

  it('announces that the realistic rider could not be loaded where a choice brought it — #5305', async () => {
    const world = (each: 'realistic' | 'stylised'): Promise<typeof each> => Promise.resolve(each);
    renderer.told.push(world('realistic'), world('stylised'), world('realistic'));
    await open();
    await comeIntoView();
    // The region is there, and empty, before there is anything to say in it.
    const region = document.querySelector('.oyl-rider-look__picture [role="status"]');
    expect(region?.textContent).toBe('');
    expect(saysNotLoaded()).toBe(false);
    await choose('purple');
    expect(saysNotLoaded()).toBe(true);
    expect(announced()).toBe(`iNote: ${WORDS.notLoaded}`);
    expect(document.querySelector('.oyl-rider-look__picture [role="status"]')).toBe(region);
    expectClean('Settings, with the realistic rider not loaded for a choice');
    await choose('green');
    expect(saysNotLoaded()).toBe(false);
    expect(announced()).toBe('');
  });

  it.each(['with no graphics context', 'when the system takes the context back'])(
    'says there is no picture, and leaves the choices, %s',
    async (when) => {
      if (when === 'with no graphics context') renderer.answers = 'none';
      await open();
      await comeIntoView();
      if (when !== 'with no graphics context') {
        act(
          () => void document.querySelector('canvas')?.dispatchEvent(new Event('webglcontextlost')),
        );
      }
      expect(document.body.textContent).toContain(WORDS.none);
      expect(document.querySelector('canvas'), 'no empty box').toBeNull();
      expect(document.activeElement, 'nothing had focus, so nothing takes it').toBe(document.body);
      expect(queryAll(document.body, 'button').map((each) => each.textContent)).not.toContain(
        WORDS.turnLeft,
      );
      await choose('purple');
      expect(document.querySelector<HTMLInputElement>('input[value="purple"]')?.checked).toBe(true);
      expectClean('Settings, with no picture');
    },
  );
});
