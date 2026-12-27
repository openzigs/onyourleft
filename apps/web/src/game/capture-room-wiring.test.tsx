// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4937's group ride: the scripted room, joined from the real room panel and
 * ridden through the real `GameView` on the capture's own clock, as the capture
 * tool does both (`tools/capture/render-capture.ts` §`withCaptureRide`). Read
 * back from the riders the view was handed and from what the HUD says.
 *
 * That it reaches no trainer, records nothing and asks no server is
 * `simulated-rider-wiring.test.tsx`'s, on its bench.
 */

import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms } from '@onyourleft/domain';
import { decodeGpxRoute } from '@onyourleft/fit';

import {
  CAPTURE_RIDER_KILOGRAMS,
  CAPTURE_ROUTE_NAME,
  captureRouteGpx,
} from '../../tools/capture/capture-args';
import { installCaptureClock, type CaptureClockControl } from '../../tools/capture/capture-clock';
import { mount, queryAll, settle, typeInto, type Mounted } from '../testing/mount';

import { CAPTURE_MODE, CAPTURE_SCENES, type CaptureTarget } from './capture-scene';
import { GameView, type GamePort } from './GameView';
import type { GameRenderer, SceneFrame } from './port';
import { loadBuiltInPresets } from './presets/presets';
import { NO_SENSORS } from './sensors';

const { profile } = decodeGpxRoute(captureRouteGpx());
/** Far fewer than a film's: the ride's own step is a twentieth of a second, and each frame is a whole one of the page's. */
const FPS = 2;

function gamePort(id = 'route-own'): GamePort {
  return {
    listRoutes: () => Promise.resolve([{ id, name: CAPTURE_ROUTE_NAME, profile, attempts: 0 }]),
    // Where the scene's own route is since #4962.
    listPresets: () => loadBuiltInPresets(),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => NO_SENSORS,
  };
}

/** Every frame the view was asked to draw. */
const drawn: SceneFrame[] = [];

function renderer(): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame) => {
        drawn.push(frame);
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/**
 * A stand-in for the window: its own animation frames, which nothing runs
 * until the clock holds them, a base clock standing at nought, and the test
 * runner's own timers, so `settle` still turns the event loop. The game's
 * `requestAnimationFrame` is the stand-in's, and its `now` the stand-in's
 * `performance.now`, both as the capture clock replaced them.
 */
function stage(): { readonly clock: CaptureClockControl; readonly now: () => number } {
  let nextFrame = 0;
  const target = {
    performance: { now: () => 0 },
    Date,
    requestAnimationFrame: (): number => {
      nextFrame += 1;
      return nextFrame;
    },
    cancelAnimationFrame: () => undefined,
    setTimeout: (handler: unknown, timeout?: number) =>
      setTimeout(handler as () => void, timeout) as unknown as number,
    clearTimeout: (handle?: number) => {
      clearTimeout(handle);
    },
    setInterval: (handler: unknown, timeout?: number) =>
      setInterval(handler as () => void, timeout) as unknown as number,
    clearInterval: (handle?: number) => {
      clearInterval(handle);
    },
  };
  const clock = installCaptureClock(target);
  vi.stubGlobal('requestAnimationFrame', target.requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', target.cancelAnimationFrame);
  return { clock, now: () => target.performance.now() };
}

/** What the game published for the capture tool on its last drawn frame. */
function published(): CaptureTarget['__oylCapture'] {
  return (globalThis as CaptureTarget).__oylCapture;
}

let mounted: Mounted | undefined;
let on: ReturnType<typeof stage>;

// Read once and kept, so that nothing below waits on ten files.
beforeAll(() => loadBuiltInPresets());

beforeEach(() => {
  on = stage();
  vi.stubEnv('MODE', CAPTURE_MODE);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  globalThis.location.hash = '';
  drawn.length = 0;
  ridden = 0;
  delete (globalThis as CaptureTarget).__oylCapture;
});

const root = (): ParentNode => mounted?.container ?? document;

function button(words: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(root(), 'button').find((each) =>
    (each.textContent ?? '').startsWith(words),
  );
}

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('no such button');
  await act(async () => {
    element.click();
    await Promise.resolve();
  });
  await settle();
}

/** The HUD field labelled `label`, as it reads. */
function field(label: string): string | undefined {
  return queryAll(root(), '.oyl-hud__field')
    .find((each) => (each.querySelector('dt')?.textContent ?? '').startsWith(label))
    ?.querySelector('dd')?.textContent;
}

async function open(): Promise<void> {
  globalThis.location.hash = '#/game?capture=group-ride';
  mounted = await mount(
    <GameView
      port={gamePort()}
      renderer={() => Promise.resolve(renderer())}
      now={on.now}
      riderMass={kilograms(CAPTURE_RIDER_KILOGRAMS)}
      riderBody="female"
      kitColour="green"
    />,
  );
  await settle();
}

const codeBox = (): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(root(), 'input').find((each) =>
    each.closest('label')?.textContent.startsWith('Room code'),
  );

/** Join by a code and set the draft strength, as the scene's own `setup` does. */
async function join(): Promise<void> {
  await typeInto(codeBox() as HTMLInputElement, 'CAPTURE');
  await clickThrough(button('Join the room'));
  await settle();
  const setup = CAPTURE_SCENES['group-ride']?.setup;
  expect(setup).toMatchObject({ label: 'Draft strength', key: 'ArrowLeft' });
  const slider = queryAll<HTMLInputElement>(root(), 'input[type=range]').find((each) =>
    (each.labels?.[0]?.textContent ?? '').startsWith(setup?.label ?? '?'),
  );
  if (slider === undefined) throw new Error('the room offers no draft strength');
  // The key's own step, which jsdom does not take.
  await typeInto(slider, String(100 - Number(slider.step) * (setup?.times ?? 0)));
}

/** The last frame of the ride {@link rideTo} stepped it to. */
let ridden = 0;

async function rideTo(second: number): Promise<SceneFrame> {
  while (ridden < second * FPS) {
    ridden += 1;
    await act(async () => {
      on.clock.stepTo((ridden * 1000) / FPS);
      await Promise.resolve();
    });
  }
  await settle();
  return drawn.at(-1) as SceneFrame;
}

const others = (frame: SceneFrame): number =>
  frame.markers.filter((marker) => marker.kind === 'remote').length;

describe('the scripted group ride — #4937', () => {
  it('is joined from the room panel at the strength set there, and drawn and read as the script has it', async () => {
    await open();
    await join();
    on.clock.hold();
    await clickThrough(button('Ride in the room'));
    await settle();
    for (let tries = 0; tries < 20 && (published()?.drawn ?? 0) === 0; tries += 1) {
      await act(async () => {
        on.clock.frame();
        await Promise.resolve();
      });
      await settle();
    }
    // Three up the road, whose wheels are out of reach.
    expect(others(await rideTo(15))).toBe(3);
    const far = Number.parseInt(field('Draft') ?? '', 10);
    // #4962: on the scene's own road, not the rider's first, and it says whose map that is of.
    // #4977: from where the scene starts on it, which is near the end of the lap.
    expect(field('To go')).toMatch(/^0\.5\d km/u);
    expect(root().textContent).toContain('© OpenStreetMap contributors');
    // On their wheels, and two more behind.
    expect(others(await rideTo(41))).toBe(5);
    const line = Number.parseInt(field('Draft') ?? '', 10);
    expect(line).toBeGreaterThan(far + 10);
    expect(field('Nearby')).toBe('5 riders');
    // Seven tenths of what the line gives, which is what was set before the ride.
    expect(field('Draft')).toMatch(/^32/u);
    // The one on the front goes to the back.
    await rideTo(55);
    expect(Number.parseInt(field('Draft') ?? '', 10)).toBeLessThan(line - 2);
    // And who is riding is said to the tool, which films nobody else.
    expect(published()?.rider).toEqual({ body: 'female', kit: 'green' });
  });

  it('has no room to join in a release build', async () => {
    vi.stubEnv('MODE', 'production');
    await open();
    expect(codeBox()).toBeUndefined();
  });

  it('and none on a capture scene that has none — the control', async () => {
    await open();
    expect(codeBox()).toBeDefined();
    mounted?.unmount();
    globalThis.location.hash = '#/game?capture=pacer-gap';
    mounted = await mount(
      <GameView
        port={gamePort()}
        renderer={() => Promise.resolve(renderer())}
        now={on.now}
        riderMass={kilograms(CAPTURE_RIDER_KILOGRAMS)}
      />,
    );
    await settle();
    expect(codeBox()).toBeUndefined();
  });
});
