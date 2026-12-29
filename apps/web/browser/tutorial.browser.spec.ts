// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The tutorial maker's film loop, in a real browser, over the app as it is
 * released (`dist`) — #5009.
 *
 * What only this can say: that a script's touch, typing and scroll reach the
 * app's own controls, that the made-up devices bring up each pairing screen's
 * own words, that a zoom is drawn at the picture's size, and that the same
 * script shows the same thing on every frame of a second film. ⚠️ The pictures
 * themselves are not compared byte for byte: the browser draws some edges a
 * shade differently from one run to the next. The timings, the words a script may use and
 * the sound have Vitest cases beside their code; the voice and the encoder are
 * not run here, since a runner has neither the model nor a reason to encode.
 *
 * ⚠️ The browser here is the maker's own (`render-capture.ts`
 * §`withCapturePage`), launched with this gate's flags; `page` only reads
 * pixels back out of what was filmed.
 */

import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import { linkNotMade, NOT_FOUND, POWER_BUT_NO_CONTROL } from '../src/ride/pairing-words';
import { BLUETOOTH_WHY, LOOK_FOR_DEVICES } from '../src/support/bluetooth-ask';
import type { ClipFrame } from '../tools/capture/tutorial/footage';
import { STRAP_NAME, TRAINER_NAME } from '../tools/capture/tutorial/radio-bench';
import { filmTutorial } from '../tools/capture/tutorial/render-tutorial';
import { CONNECT_TUTORIAL } from '../tools/capture/tutorial/scripts/connect';
import { SHAPES, type ShapeName } from '../tools/capture/tutorial/tutorial-args';
import { inPicture, lookBox, ZOOM } from '../tools/capture/tutorial/tutorial-camera';
import { intersects, union, type Box } from '../tools/capture/caption-layout';
import {
  CAMERA_SECONDS,
  planTutorial,
  PRESS_SECONDS,
  type TutorialPlan,
} from '../tools/capture/tutorial/tutorial-plan';
import {
  tutorialLines,
  type TutorialScene,
  type TutorialStep,
} from '../tools/capture/tutorial/tutorial-script';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));

/** Frames a second: enough for each step to happen, and few enough to be quick. */
const FPS = 2;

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

async function film(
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
function colours(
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
const ACCENT = [0xaf, 0xf1, 0x3c, 255];

/**
 * One picture of one colour, for every frame of a clip: the footage is on nobody's
 * machine but the maker's. As large as a real one: a small one is drawn soft at its edge.
 */
async function plainClip(page: Page, colour: string): Promise<ClipFrame> {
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

const PAIR_TRAINER = { button: 'Pair a smart trainer', nth: 0 };
const devices = (steps: readonly TutorialStep[]): TutorialScene => ({
  id: 'devices',
  open: '#/devices',
  steps,
});

test.describe('a tutorial’s film — #5009', () => {
  test('pairs with no hardware, and is told of a refused and a lost trainer in the app’s own words', async () => {
    const { words } = await film([
      devices([
        { bluetooth: { trainer: 'refused' } },
        { tap: PAIR_TRAINER },
        { bluetooth: { trainer: 'ready' } },
        { tap: PAIR_TRAINER },
        { tap: { button: 'Pair a heart rate strap' } },
        { bluetooth: { trainer: 'lost' } },
        { tap: { button: `Forget ${TRAINER_NAME}` } },
      ]),
    ]);
    const [, refused, , paired, strap, lost, forgotten] = words;
    expect(refused).toContain(linkNotMade(TRAINER_NAME));
    expect(paired).toContain(`${TRAINER_NAME}: Connected`);
    expect(paired).not.toContain(linkNotMade(TRAINER_NAME));
    expect(strap).toContain(`${STRAP_NAME}: Connected`);
    expect(lost).toContain(`${TRAINER_NAME}: Link lost`);
    expect(lost).toContain(`${STRAP_NAME}: Connected`);
    expect(forgotten).not.toContain(TRAINER_NAME);
  });

  test('pairs a trainer another app holds, whose control the Ride screen then cannot have', async () => {
    const ask = { button: 'Ask the trainer for control' };
    const { words } = await film([
      devices([{ bluetooth: { trainer: 'held' } }, { tap: PAIR_TRAINER }]),
      { id: 'ride', open: '#/ride', steps: [{ scroll: ask }, { tap: ask }] },
    ]);
    const [, paired, before, asked] = words;
    expect(paired).toContain(`${TRAINER_NAME}: Connected`);
    expect(before).not.toContain(POWER_BUT_NO_CONTROL);
    expect(asked).toContain(POWER_BUT_NO_CONTROL);
  });

  const WEIGHT = { field: 'Your weight (kg)' };
  const settings: TutorialScene = {
    id: 'settings',
    open: '#/settings/selected/you',
    steps: [
      { say: ['A line.'], scroll: WEIGHT },
      { look: { at: WEIGHT }, type: { into: WEIGHT, text: '68' } },
      { tap: { button: 'Save weight' } },
      { look: 'whole', seconds: 1 },
    ],
  };

  for (const shape of ['tablet', 'phone'] as const) {
    test(`scrolls, types and saves on a ${shape}, the picture one size through a zoom`, async () => {
      const { words, pictures } = await film([settings], shape);
      expect(words[0]).toContain('Rides use 72.0 kg.');
      expect(words[2]).toContain('Rides use 68.0 kg.');
      const { width, height } = SHAPES[shape];
      const sizes = pictures.map(
        (png) => `${String(png.readUInt32BE(16))}x${String(png.readUInt32BE(20))}`,
      );
      expect(new Set(sizes)).toEqual(new Set([`${String(width)}x${String(height)}`]));
    });
  }

  test('shows the same on every frame of a second film', async () => {
    const scene = devices([{ tap: PAIR_TRAINER }, { scroll: { button: 'Pair a power meter' } }]);
    const first = await film([scene], 'phone');
    expect(new Set(first.shown).size).toBeGreaterThan(2);
    expect((await film([scene], 'phone')).shown).toEqual(first.shown);
  });

  // On a phone, whose whole page scrolls, so the picture is of a page that has moved.
  test('rings a control where the zoom has brought it, shows the finger as it presses, and draws the line', async ({
    page,
  }) => {
    // The shortest of the four: a label as wide as the picture stops the zoom early,
    // and how wide a label is depends on the machine's letters.
    const control = { button: 'Pair a power meter' };
    const boxes: Box[] = [];
    let scrolled = 0;
    let lit = 0;
    const { plan, pictures } = await film(
      [
        devices([
          { scroll: control },
          {
            say: ['A line with enough in it to find.'],
            look: { at: control },
            seconds: 3,
          },
          { tap: control },
        ]),
      ],
      'phone',
      async (filmed) => {
        const box = await filmed.getByRole('button', { name: control.button }).boundingBox();
        boxes.push(box ?? { x: 0, y: 0, width: 0, height: 0 });
        scrolled = await filmed.evaluate(() => window.scrollY);
        lit = await filmed.locator('button:hover').count();
      },
    );
    expect(scrolled).toBeGreaterThan(0);
    // The touch leaves no other control lit as if it were touched next.
    expect(lit).toBe(0);
    const { width, height, ratio } = SHAPES.phone;
    const view = { width: width / ratio, height: height / ratio };
    const [, looking, tapping] = plan.scenes[0]?.steps ?? [];
    const arrived = (looking?.first ?? 0) + (looking?.frames ?? 0) - 1;
    const box = boxes[arrived];
    if (box === undefined) throw new Error('nothing was filmed');
    const near = inPicture(box, lookBox(box, ZOOM, view), view);
    expect(near.width).toBeGreaterThan(box.width * 1.3);
    // In the middle of the ring's left side, as `tutorial-page.ts` draws it.
    const ringAt = (at: Box) => ({
      x: (at.x - 0.0085 * view.width) * ratio,
      y: (at.y + at.height / 2) * ratio,
    });
    const middle = { x: (near.x + near.width / 2) * ratio, y: (near.y + near.height / 2) * ratio };
    expect(await colours(page, pictures[arrived], [ringAt(near)])).toEqual([ACCENT]);
    expect(await colours(page, pictures[0], [ringAt(box), ringAt(near)])).not.toContainEqual(
      ACCENT,
    );

    // The finger is near white; the button and its green words have next to no blue.
    const press = pictures[(tapping?.act ?? 0) + PRESS_SECONDS * FPS];
    const [[, , button = 255] = [], [, , finger = 0] = []] = [
      ...(await colours(page, pictures[arrived], [middle])),
      ...(await colours(page, press, [middle])),
    ];
    expect(finger - button).toBeGreaterThan(80);

    // The caption: two frames of the one still picture, with the line and without.
    const still = Math.ceil(((looking?.first ?? 0) / FPS + CAMERA_SECONDS) * FPS);
    expect(still / FPS).toBeLessThan(plan.lines[0]?.until ?? 0);
    const grid = Array.from({ length: 160 * 160 }, (_, at) => ({
      x: ((at % 160) + 0.5) * (width / 160),
      y: (Math.floor(at / 160) + 0.5) * (height / 160),
    }));
    const [withLine, without] = [
      await colours(page, pictures[still], grid),
      await colours(page, pictures[arrived], grid),
    ];
    const changed = grid.filter(
      (_, at) => Math.abs((withLine[at]?.[0] ?? 0) - (without[at]?.[0] ?? 0)) > 60,
    );
    expect(changed.length).toBeGreaterThan(10);
    expect(changed.every(({ y }) => y > height * (2 / 3))).toBe(true);
  });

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

  test('stops, naming the scene, on a control that is not there, is there twice, or is out of the picture', async () => {
    await expect(film([devices([{ tap: { button: 'Pair a kettle' } }])])).rejects.toThrow(
      /scene devices: the button “Pair a kettle” is not on the screen/u,
    );
    await expect(film([devices([{ tap: { button: 'Pair a smart trainer' } }])])).rejects.toThrow(
      /is on the screen 2 times: say which/u,
    );
    await expect(
      film([{ ...settings, steps: [{ tap: { button: 'Save weight' } }] }], 'phone'),
    ).rejects.toThrow(/the button “Save weight” is out of the picture/u);
  });
});
