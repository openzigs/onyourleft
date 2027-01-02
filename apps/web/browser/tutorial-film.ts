// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the two specs over the tutorial maker's film loop share: a short script
 * filmed in the built app, and the colours read back out of its pictures.
 * `tutorial.browser.spec.ts` has #5009's cases and
 * `tutorial-cards.browser.spec.ts` #5010's; they are two files so that the
 * browser shards can divide them (`docs/agents/ci.md` §"Seven browser shards").
 */

import { fileURLToPath } from 'node:url';

import { expect, type Page } from '@playwright/test';

import type { ClipFrame } from '../tools/capture/tutorial/footage';
import { filmTutorial } from '../tools/capture/tutorial/render-tutorial';
import { SHAPES, type ShapeName } from '../tools/capture/tutorial/tutorial-args';
import { planTutorial, type TutorialPlan } from '../tools/capture/tutorial/tutorial-plan';
import {
  tutorialLines,
  type TutorialScene,
  type TutorialStep,
} from '../tools/capture/tutorial/tutorial-script';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));

/** Frames a second: enough for each step to happen, and few enough to be quick. */
export const FPS = 2;

const planOf = (scenes: readonly TutorialScene[], fps: number): TutorialPlan => {
  const script = { id: 'check', title: 'A check', scenes };
  return planTutorial(
    script,
    tutorialLines(script).map(() => 1),
    fps,
  );
};

interface Filmed {
  readonly plan: TutorialPlan;
  /** The words on the screen at the last frame of each step. */
  readonly words: readonly string[];
  /** What the page shows on every frame: its words, what its boxes hold, and how far it is scrolled. */
  readonly shown: readonly string[];
  readonly pictures: readonly Buffer[];
}

export async function film(
  scenes: readonly TutorialScene[],
  shape: ShapeName = 'tablet',
  look?: (page: Page, frame: number) => Promise<void>,
  clip?: ClipFrame,
  fps = FPS,
): Promise<Filmed> {
  const plan = planOf(scenes, fps);
  const shown: string[] = [];
  const pictures: Buffer[] = [];
  await filmTutorial(plan, SHAPES[shape], {
    dist: DIST,
    clip,
    beforeShot: async (page, frame) => {
      await look?.(page, frame);
      shown.push(
        await page.evaluate(() =>
          [
            document.querySelector('main')?.innerText ?? '',
            ...[...document.querySelectorAll('input')].map((box) => box.value),
            ...[...document.querySelectorAll('main, main *')].map((part) => part.scrollTop),
            window.scrollY,
          ].join('\n'),
        ),
      );
    },
    take: (png, frame) => {
      expect(frame).toBe(pictures.length);
      pictures.push(png);
      return Promise.resolve();
    },
  });
  expect(pictures).toHaveLength(plan.frames);
  const words = plan.scenes.flatMap(({ steps }) =>
    steps.map(({ first, frames }) => shown[first + frames - 1] ?? ''),
  );
  return { plan, words, shown, pictures };
}

/** The colours of `png` at `points`, in its own pixels. */
export function colours(
  page: Page,
  png: Buffer | undefined,
  points: readonly { readonly x: number; readonly y: number }[],
): Promise<readonly (readonly number[])[]> {
  return page.evaluate(
    async ([source, at]) => {
      const image = await createImageBitmap(await (await fetch(source)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d');
      context?.drawImage(image, 0, 0);
      return at.map(({ x, y }) => [
        ...(context?.getImageData(Math.round(x), Math.round(y), 1, 1).data ?? []),
      ]);
    },
    [`data:image/png;base64,${png?.toString('base64') ?? ''}`, points] as const,
  );
}

/** The app's accent, which the ring and a step's number are drawn in. */
export const ACCENT = [0xaf, 0xf1, 0x3c, 255];

/**
 * One picture of one colour, for every frame of a clip: the footage is on nobody's
 * machine but the maker's. As large as a real one: a small one is drawn soft at its edge.
 */
export async function plainClip(page: Page, colour: string): Promise<ClipFrame> {
  const picture = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: 1920, height: 1080 });
    const context = canvas.getContext('2d');
    if (context) context.fillStyle = fill;
    context?.fillRect(0, 0, 1920, 1080);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  }, colour);
  return () => Buffer.from(picture, 'base64');
}

export const PAIR_TRAINER = { button: 'Pair a smart trainer', nth: 0 };
export const devices = (steps: readonly TutorialStep[]): TutorialScene => ({
  id: 'devices',
  open: '#/devices',
  steps,
});
