// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a tutorial shows that is not the app, in a real browser — #5010: its
 * cards, the number of its step, the devices a scene opens with, and the app
 * that waits while a list is drawn over it. The film loop itself has
 * `tutorial.browser.spec.ts`, whose notes on the browser hold here too.
 */

import { expect, test } from '@playwright/test';

import { NOT_FOUND } from '../src/ride/pairing-words';
import { BLUETOOTH_WHY, LOOK_FOR_DEVICES } from '../src/support/bluetooth-ask';
import { STRAP_NAME, TRAINER_NAME } from '../tools/capture/tutorial/radio-bench';
import { CONNECT_TUTORIAL } from '../tools/capture/tutorial/scripts/connect';
import { SHAPES } from '../tools/capture/tutorial/tutorial-args';
import { inPicture, lookBox, ZOOM } from '../tools/capture/tutorial/tutorial-camera';
import { intersects, union, type Box } from '../tools/capture/caption-layout';
import type { TutorialScene } from '../tools/capture/tutorial/tutorial-script';
import { film, colours, ACCENT, plainClip, PAIR_TRAINER, devices } from './tutorial-film';

test.describe('a tutorial’s cards — #5010', () => {
  test('waits at the drawn list for the device that is pressed in it, or for none', async () => {
    const list = { kind: 'devices', names: [TRAINER_NAME] } as const;
    const { words } = await film([
      devices([
        { tap: PAIR_TRAINER },
        { card: list },
        { card: list, press: 'Close' },
        { tap: PAIR_TRAINER },
        { card: list, press: TRAINER_NAME },
      ]),
    ]);
    const [asked, waiting, closed, , chosen] = words;
    for (const before of [asked, waiting]) {
      expect(before).toContain('Nothing paired yet');
      expect(before).not.toContain(NOT_FOUND);
    }
    expect(closed).toContain(NOT_FOUND);
    expect(chosen).toContain(`${TRAINER_NAME}: Connected`);
    expect(chosen).not.toContain(NOT_FOUND);
  });

  test('opens on the devices a scene says are paired, and no others', async () => {
    const { shown } = await film([
      { ...devices([{ seconds: 0.5 }]), paired: ['strap'] },
      { ...devices([{ seconds: 0.5 }]), id: 'later', paired: ['trainer'] },
    ]);
    const [first, last] = [shown[0], shown.at(-1)];
    expect(first).toContain(`${STRAP_NAME}: Connected`);
    expect(first).not.toContain(TRAINER_NAME);
    expect(last).toContain(`${TRAINER_NAME}: Connected`);
    expect(last).not.toContain(STRAP_NAME);
  });

  test('shows the phone’s own question in the phone’s app, and waits as it does while Android asks', async () => {
    const { words } = await film([
      {
        ...devices([
          { seconds: 0.5 },
          { look: { at: { button: LOOK_FOR_DEVICES } }, tap: { button: LOOK_FOR_DEVICES } },
          {
            card: { kind: 'panel', as: 'window', title: 'Allow?', button: 'Allow' },
            press: 'Allow',
          },
        ]),
        app: 'phone',
      },
    ]);
    expect(words[0]).toContain(BLUETOOTH_WHY);
    expect(words[2]).toContain('Asking this phone about Bluetooth.');
  });

  test('covers the whole picture with a clip’s own frame, however near the camera is, and gives it back', async ({
    page,
  }) => {
    // Drawn here, a red of its own a frame and a blue right edge: the footage is
    // on nobody's machine but the maker's.
    const reds = [200, 120, 40, 40, 40, 40];
    const frames = await page.evaluate(
      (shades) =>
        shades.map((red) => {
          const canvas = document.createElement('canvas');
          Object.assign(canvas, { width: 16, height: 9 });
          const context = canvas.getContext('2d');
          if (context) context.fillStyle = `rgb(${String(red)} 0 90)`;
          context?.fillRect(0, 0, 16, 9);
          if (context) context.fillStyle = 'rgb(0 0 200)';
          context?.fillRect(12, 0, 4, 9);
          return canvas.toDataURL('image/png').split(',')[1] ?? '';
        }),
      reds,
    );
    const { plan, pictures } = await film(
      [
        devices([
          { look: { at: PAIR_TRAINER }, seconds: 1 },
          { card: { kind: 'clip', clip: 'hello' }, seconds: 1.5 },
          { seconds: 1 },
        ]),
      ],
      'tablet',
      undefined,
      (_, frame) => Buffer.from(frames[frame] ?? '', 'base64'),
    );
    const [, clip, after] = plan.scenes[0]?.steps ?? [];
    const { width, height } = SHAPES.tablet;
    const corners = [
      { x: 0, y: 0 },
      { x: width - 1, y: 0 },
      { x: 0, y: height - 1 },
      { x: width - 1, y: height - 1 },
    ];
    for (const at of [0, 1, 2]) {
      const seen = await colours(page, pictures[(clip?.first ?? 0) + at], corners);
      const [left, right] = [
        [reds[at], 0, 90, 255],
        [0, 0, 200, 255],
      ];
      expect(seen).toEqual([left, right, left, right]);
    }
    const given = await colours(page, pictures[(after?.first ?? 0) + 1], corners);
    expect(given).not.toContainEqual([40, 0, 90, 255]);
    expect(given).not.toContainEqual([0, 0, 200, 255]);
  });

  test('opens tutorial 1 on the host, whole, and brings its title in over the screen before it', async ({
    page,
  }) => {
    // Enough frames a second for a fade to have one part of the way.
    const fps = 5;
    const opacity: number[] = [];
    const { plan, pictures, shown } = await film(
      CONNECT_TUTORIAL.scenes.slice(0, 2),
      'tablet',
      async (filmed) => {
        opacity.push(
          await filmed.evaluate(() =>
            Number(window.__oylTutorial?.root.getElementById('card-over')?.style.opacity),
          ),
        );
      },
      await plainClip(page, 'rgb(200 0 90)'),
      fps,
    );
    const { width, height } = SHAPES.tablet;
    const across = [0.02, 0.25, 0.5, 0.75, 0.98];
    const grid = across.flatMap((x) => across.map((y) => ({ x: x * width, y: y * height })));
    expect(await colours(page, pictures[0], grid)).toEqual(grid.map(() => [200, 0, 90, 255]));

    const title = plan.scenes[1]?.first ?? 0;
    expect(opacity[title]).toBeGreaterThan(0);
    expect(opacity[title]).toBeLessThan(1);
    expect(shown[title - 1]).toContain(`${TRAINER_NAME}: Connected`);
    expect(shown[title]).toBe(shown[title - 1]);
  });

  const LONG = `Next, ${'let us take it for a ride, '.repeat(3)}`.trim();
  const NEXT_RIDE = CONNECT_TUTORIAL.scenes.at(-1)?.steps.at(-1)?.say?.[0] ?? '';
  const closingOn = (line: string): TutorialScene =>
    devices([
      { card: { kind: 'clip', clip: 'hello' }, seconds: 0.5 },
      { card: { kind: 'next', title: 'Your first ride' }, say: [line], seconds: 3 },
    ]);
  for (const [shape, line] of [
    ['tablet', NEXT_RIDE],
    ['phone', NEXT_RIDE],
    ['phone', LONG],
  ] as const) {
    test(`keeps the closing card’s credits clear of its caption on a ${shape}, under a line of ${String(line.length)}`, async ({
      page,
    }) => {
      interface Closing {
        readonly caption: Box;
        readonly up: string;
        readonly credits: readonly (Box & { readonly text: string })[];
      }
      const drawn: Closing[] = [];
      const { plan } = await film(
        [closingOn(line)],
        shape,
        async (filmed) => {
          drawn.push(
            await filmed.evaluate(() => {
              const root = window.__oylTutorial?.root;
              const boxOf = (part: Element | null | undefined) => {
                const { x = 0, y = 0, width = 0, height = 0 } = part?.getBoundingClientRect() ?? {};
                return { x, y, width, height };
              };
              const caption = root?.getElementById('caption');
              return {
                caption: boxOf(caption),
                up: caption?.style.opacity === '1' ? caption.textContent : '',
                credits: [...(root?.querySelectorAll('#card-over .credit') ?? [])].map((part) => ({
                  ...boxOf(part),
                  text: part.textContent,
                })),
              };
            }),
          );
        },
        await plainClip(page, 'rgb(200 0 90)'),
      );
      const closing = plan.scenes[0]?.steps[1];
      const { caption, up, credits } = drawn[(closing?.act ?? 0) - 1] ?? {};
      expect(up).toBe(line);
      expect(credits?.map(({ text }) => text)).toEqual(plan.credits.map(({ text }) => text));
      const { width, height, ratio } = SHAPES[shape];
      for (const credit of credits ?? []) {
        expect(credit.width).toBeGreaterThan(0);
        expect(credit.x + credit.width).toBeLessThanOrEqual(width / ratio);
        expect(credit.y + credit.height).toBeLessThanOrEqual(height / ratio);
        expect(caption && intersects(credit, caption)).toBe(false);
        // At the foot, where every caption is, not sent above the card.
        expect(caption?.y).toBeGreaterThan(credit.y);
      }
    });
  }

  test('stops, naming the line, rather than cover the credits', async ({ page }) => {
    const clip = await plainClip(page, 'rgb(200 0 90)');
    await expect(film([closingOn(LONG)], 'tablet', undefined, clip)).rejects.toThrow(
      /there is no room for it clear of what it is about/u,
    );
  });

  test('shows the step’s number and name clear of a card, and rings two controls as one and the part of a card that is pressed', async ({
    page,
  }) => {
    const pair = {
      at: { button: 'Pair a heart rate strap' },
      and: { button: 'Pair a power meter' },
    };
    interface Drawn {
      readonly controls: readonly Box[];
      readonly number: Box;
      /** The step's words, and how solid they are. */
      readonly step: string;
      readonly press: Box | undefined;
    }
    const drawn: Drawn[] = [];
    const { plan, pictures } = await film(
      [
        {
          ...devices([
            { look: pair, seconds: 2 },
            {
              card: { kind: 'panel', as: 'phone', title: 'Allow?', button: 'Allow' },
              press: 'Allow',
              seconds: 2,
            },
          ]),
          chapter: 'Pair your strap and your meter',
          step: 1,
        },
      ],
      'tablet',
      async (filmed) => {
        const controls = await Promise.all(
          [pair.at, pair.and].map(({ button }) =>
            filmed.getByRole('button', { name: button, exact: true }).boundingBox(),
          ),
        );
        const marks = await filmed.evaluate(() => {
          const root = window.__oylTutorial?.root;
          const step = root?.getElementById('step');
          const boxOf = (part: Element | null | undefined) => {
            const { x = 0, y = 0, width = 0, height = 0 } = part?.getBoundingClientRect() ?? {};
            return { x, y, width, height };
          };
          const press = root?.querySelector('#card-over [data-press]');
          return {
            number: boxOf(step?.children[0]),
            step: [...(step?.children ?? [])].map((part) => part.textContent).join(' '),
            press: press ? boxOf(press) : undefined,
          };
        });
        drawn.push({ ...marks, controls: controls.filter((box) => box !== null) });
      },
    );
    const { width, height, ratio } = SHAPES.tablet;
    const view = { width: width / ratio, height: height / ratio };
    const [looking, pressing] = (plan.scenes[0]?.steps ?? []).map(({ first, frames }) => {
      const last = first + frames - 1;
      const marks = drawn[last];
      if (marks === undefined) throw new Error('nothing was filmed');
      return { ...marks, picture: pictures[last] };
    });
    const [strap, meter] = looking?.controls ?? [];
    if (!looking || !pressing?.press || !strap || !meter) throw new Error('nothing was drawn');
    // The picture stays on the two controls while the card is up.
    const both = union(strap, meter);
    const shown = lookBox(both, ZOOM, view);
    /** The middle of each side of the ring round `box`, as `tutorial-page.ts` draws it. */
    const ringRound = (box: Box) => {
      const { x, y, width: across, height: down } = inPicture(box, shown, view);
      const out = 0.0085 * Math.min(view.width, view.height);
      return [
        { x: x - out, y: y + down / 2 },
        { x: x + across + out, y: y + down / 2 },
        { x: x + across / 2, y: y - out },
        { x: x + across / 2, y: y + down + out },
      ].map((at) => ({ x: at.x * ratio, y: at.y * ratio }));
    };
    const all = [ACCENT, ACCENT, ACCENT, ACCENT];
    expect(await colours(page, looking.picture, ringRound(both))).toEqual(all);
    expect(await colours(page, pressing.picture, ringRound(pressing.press))).toEqual(all);

    // In the right corner, and in the left while a card reaches under the right.
    for (const [{ number, step, picture }, right] of [
      [looking, true],
      [pressing, false],
    ] as const) {
      expect(step).toBe('1 Pair your strap and your meter');
      const at = inPicture(number, shown, view);
      expect(at.x > view.width / 2).toBe(right);
      // Beside the digit, in the disc it is on.
      const disc = { x: (at.x + at.width * 0.15) * ratio, y: (at.y + at.height / 2) * ratio };
      expect(await colours(page, picture, [disc])).toEqual([ACCENT]);
    }
  });

  test('stops, naming the line, where a card leaves its caption no room', async () => {
    const lines = Array.from({ length: 12 }, () => 'Demo trainer');
    await expect(
      film([
        devices([
          { say: ['A line.'], card: { kind: 'panel', as: 'window', title: 'Allow?', lines } },
        ]),
      ]),
    ).rejects.toThrow(/“A line.”: there is no room for it clear of what it is about/u);
  });
});
