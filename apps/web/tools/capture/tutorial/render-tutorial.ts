// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Film a tutorial — #5009, epic #5008: the real app's own screens, touched,
 * from a script (`tutorial-script.ts`), a frame at a time.
 *
 * The menu scenes are one visit to the built app, in one page, so what a scene
 * pairs is still paired in the next. A `ride` scene is a capture's ride
 * (`../render-capture.ts` §`withCaptureRide`) in a page of its own, and a scene
 * of the phone's app the same app in another (`phone-app.ts`). All are filmed by
 * the same loop ({@link filmScene}), on the capture's stepped clock:
 *
 * 1. the step's action, on the frame the plan gives it: a real touch, a real
 *    key press, a real scroll, or a change to the made-up devices;
 * 2. every clock stepped by one frame, and, on a frame that did something, a
 *    wait until the app has read what it needed and stopped changing
 *    ({@link settle}), so how fast the machine is never shows;
 * 3. the step's card (`tutorial-cards.ts`) and the marks drawn over the page
 *    (`tutorial-page.ts`), and the picture taken.
 *
 * It stops, rather than film something untrue, on a control that is not there,
 * is there twice, or cannot be seen or touched; on a caption with no room; on
 * an error in the app; and on a ride drawn in the stylised world.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CDPSession, Locator, Page } from '@playwright/test';

import { CAPTURE_SCENES } from '../../../src/game/capture-scene';
import { releaseVersion } from '../../app-version/app-version';
import { encodeInto, encoders, startEncoder } from '../../demo/render-video';
import { hasEncoder } from '../../demo/video';
import { CAPTURE_DATE_MS, captureMp4Args } from '../capture-args';
import { placeCaption, union, type Box, type Point } from '../caption-layout';
import {
  CAPTURE_ORIGIN,
  frameProblem,
  importRoute,
  setRiderWeight,
  withCapturePage,
  withCaptureRide,
} from '../render-capture';
import { finishVideo, partialName } from '../render-script';
import type { ClipFrame, Footage } from './footage';
import { muxVoice, narrationTrack, soundSeconds, wavFile, type Speak } from './narration';
import { PHONE_APP } from './phone-app';
import { STRAP_NAME, TRAINER_NAME, type DeviceKey } from './radio-bench';
import { radioScript } from './radio-script';
import { sheetArgs } from './sheet';
import type { TutorialRequest } from './tutorial-args';
import { SHAPES, tutorialName, type Shape } from './tutorial-args';
import { between, eased, inPicture, lookBox, wholeView, ZOOM, type View } from './tutorial-camera';
import { CARD_STYLE, cardHtml, LIST_CLOSE } from './tutorial-cards';
import {
  captionLook,
  drawCards,
  drawTutorial,
  installTutorial,
  measureCaption,
  pageChanges,
  scrollPart,
  touchLands,
  type TutorialMarks,
} from './tutorial-page';
import {
  CAMERA_SECONDS,
  cardsAt,
  clipsWanted,
  KEY_SECONDS,
  lineAt,
  opensList,
  planProblems,
  planTutorial,
  PRESS_SECONDS,
  SCROLL_SECONDS,
  sheetFrames,
  TOUCH_SECONDS,
  tutorialAbout,
  tutorialChapters,
  tutorialSrt,
  tutorialTranscript,
  type PlannedScene,
  type PlannedStep,
  type ShownCard,
  type TutorialPlan,
} from './tutorial-plan';
import {
  actionOf,
  isList,
  tutorialLines,
  tutorialProblems,
  type BeforeStep,
  type Control,
  type Look,
  type TutorialScene,
  type TutorialScript,
} from './tutorial-script';

const REPOSITORY = fileURLToPath(new URL('../../../../..', import.meta.url));

/**
 * How long a screen that has just been opened is run before it is filmed, in
 * seconds of its clock: a frame at a time, the app left to settle after each,
 * since what it reads arrives in real time and is then shown by a timer. And
 * the least frames that is, for a film of very few a second.
 */
const OPENING_SECONDS = 1;
const OPENING_FRAMES = 10;
/** How often the app is asked whether it has settled, and how many quiet answers in a row are enough. */
const QUIET_EVERY_MS = 30;
const QUIET_ANSWERS = 4;
/** How long an app that never settles is waited for. */
const QUIET_LIMIT_MS = 15_000;

/**
 * Run in the page before the app: there is no service worker, as in a private
 * window. The capture's browser blocks one by answering its registration with
 * nothing at all, which the app takes for a fault and throws on, and a fault in
 * the app stops the film.
 */
const NO_WORKER = "Object.defineProperty(navigator, 'serviceWorker', { value: undefined });\n";

/** The logo the app opens on, for the title and the closing card. */
const LOGO = fileURLToPath(new URL('../../../src/brand/logo-dark.webp', import.meta.url));

/** Takes the frames, in order. */
export type TakeFrame = (png: Buffer, frame: number) => Promise<void>;

/** What a film needs beyond its plan. */
export interface FilmOptions {
  /** The built app. */
  readonly dist: string;
  readonly take: TakeFrame;
  /** The host's clips, for a plan that shows one. */
  readonly clip?: ClipFrame | undefined;
  /** Called before each frame is taken, with the page as it will be. For a check. */
  readonly beforeShot?: ((page: Page, frame: number) => Promise<void>) | undefined;
}

/** `control`'s one element on `page`: the words must be all of its words. */
export function locate(page: Page, control: Control): Locator {
  const found = ((): Locator => {
    if ('button' in control) {
      return page.getByRole('button', { name: control.button, exact: true });
    }
    if ('link' in control) return page.getByRole('link', { name: control.link, exact: true });
    if ('field' in control) return page.getByLabel(control.field, { exact: true });
    if ('heading' in control) {
      return page.getByRole('heading', { name: control.heading, exact: true });
    }
    if ('text' in control) return page.getByText(control.text, { exact: true });
    return page.locator(control.css);
  })().filter({ visible: true });
  return control.nth === undefined ? found : found.nth(control.nth);
}

/** What `control` is called in a message. */
export function controlName(control: Control): string {
  const { nth, ...named } = control;
  const [kind = '', words = ''] = Object.entries(named)[0] ?? [];
  return `the ${kind} “${words}”${nth === undefined ? '' : ` (${String(nth)})`}`;
}

/** A page being filmed. */
interface Studio {
  readonly page: Page;
  readonly picture: CDPSession;
  readonly view: View;
  /** Requests the page is waiting on. */
  readonly waiting: () => number;
  /** What the app threw, if it threw. */
  readonly broken: () => string | undefined;
}

async function openStudio(page: Page, shape: Shape): Promise<Studio> {
  const view = { width: shape.width / shape.ratio, height: shape.height / shape.ratio };
  let waiting = 0;
  let broken: string | undefined;
  page.on('request', () => (waiting += 1));
  page.on('requestfinished', () => (waiting -= 1));
  page.on('requestfailed', () => (waiting -= 1));
  page.on('pageerror', (error) => (broken ??= error.message));
  // ⚠️ A session of its own, for a screenshot of part of the page drawn larger,
  // which Playwright's own does not offer. It holds the page's size and pixel
  // ratio itself: a picture taken in it goes back to what IT was told, which
  // would be one pixel to the pixel.
  const picture = await page.context().newCDPSession(page);
  await picture.send('Emulation.setDeviceMetricsOverride', {
    ...view,
    deviceScaleFactor: shape.ratio,
    mobile: false,
  });
  return {
    page,
    picture,
    view,
    waiting: () => waiting,
    broken: () => broken,
  };
}

/** Wait, in real time, until the app has what it asked for and has stopped changing. */
async function settle(studio: Studio): Promise<void> {
  const until = Date.now() + QUIET_LIMIT_MS;
  let changes = -1;
  for (let quiet = 0; quiet < QUIET_ANSWERS;) {
    if (Date.now() > until) throw new Error('tutorial: the app never stopped changing');
    await studio.page.waitForTimeout(QUIET_EVERY_MS);
    const now = await studio.page.evaluate(pageChanges);
    quiet = now === changes && studio.waiting() === 0 ? quiet + 1 : 0;
    changes = now;
  }
}

/** Step every clock of the page by one frame; what the ride then says of itself, if one is on. */
function stepClock(page: Page, fps: number) {
  return page.evaluate(async (ms) => {
    const clock = window.__oylCaptureClock;
    const ran = clock?.step(ms) ?? 0;
    await clock?.settled();
    return { ran, elapsed: clock?.elapsedMs ?? 0, snapshot: window.__oylCapture };
  }, 1000 / fps);
}

/**
 * {@link stepClock}, and the app left to settle where the frame did something to
 * it or its own timers changed what it shows: either may have set it reading.
 */
async function advance(studio: Studio, fps: number, did: boolean) {
  const before = await studio.page.evaluate(pageChanges);
  const now = await stepClock(studio.page, fps);
  const changed = studio.waiting() > 0 || (await studio.page.evaluate(pageChanges)) !== before;
  if (did || changed) await settle(studio);
  return now;
}

/** The one element `control` names, or why there is not one. */
async function theOne(page: Page, control: Control): Promise<Locator> {
  const found = locate(page, control);
  const count = await found.count();
  if (count === 1) return found;
  throw new Error(
    count === 0
      ? `${controlName(control)} is not on the screen`
      : `${controlName(control)} is on the screen ${String(count)} times: say which with nth`,
  );
}

const inView = (box: Box, view: View): boolean =>
  box.x < view.width && box.y < view.height && box.x + box.width > 0 && box.y + box.height > 0;

/** Where the picture is, and what it is on its way to. */
interface Camera {
  from: Box;
  look: Look;
  /** The frame it set off on. */
  since: number;
  /** Where the control was last seen. */
  target: Box | undefined;
}

const dataUrl = (type: string, file: Buffer): string =>
  `data:${type};base64,${file.toString('base64')}`;

/** Film `planned` on `studio`'s page, whose clock is held. */
async function filmScene(
  studio: Studio,
  planned: PlannedScene,
  plan: TutorialPlan,
  options: FilmOptions,
  start: Camera,
  /** #3175: for a ride, how often it had drawn the world before its first frame here. */
  drawnBefore: number | undefined,
): Promise<Camera> {
  const { page, view } = studio;
  const camera = start;
  let shown = start.from;
  let drawn = drawnBefore;
  const logo = dataUrl('image/webp', readFileSync(LOGO));
  const { stepName } = planned;
  const cardOf = ({ card, opacity, frame }: ShownCard) => {
    const picture =
      card.kind === 'clip' && options.clip !== undefined
        ? dataUrl('image/png', options.clip(card.clip, frame))
        : undefined;
    const credits = plan.credits.map(({ text }) => text);
    return { html: cardHtml(card, { title: plan.title, credits, logo, picture }), opacity };
  };
  /** Where on the page the part of the card this step presses is, once it is drawn. */
  let pressed: Box | undefined;
  for (const step of planned.steps) {
    const { look } = step.step;
    if (look !== undefined) {
      if (look !== 'whole') {
        for (const control of [look.at, ...(look.and ? [look.and] : [])]) {
          const box = await (await theOne(page, control)).boundingBox();
          if (box === null || !inView(box, view)) {
            throw new Error(`${controlName(control)} is off the screen: scroll to it first`);
          }
        }
      }
      Object.assign(camera, { from: shown, look, since: step.first, target: undefined });
    }
    pressed = undefined;
    const act = await actor(studio, step, plan.fps, {
      shown: () => shown,
      pressed: () => pressed,
      opensList: opensList(planned, step),
    });
    for (let frame = step.first; frame < step.first + step.frames; frame += 1) {
      const did = await act.before(frame);
      // A ride changes on every frame, and reads nothing in real time.
      const now =
        drawn === undefined || did
          ? await advance(studio, plan.fps, did)
          : await stepClock(page, plan.fps);
      if (drawn !== undefined) {
        const problem = rideProblem(frame, now, drawn, planned.steps);
        if (problem !== undefined) throw new Error(problem);
        drawn = now.snapshot?.drawn ?? drawn;
      }
      // Behind a card the picture stays where it is, whatever the app does there.
      const target = step.card === undefined ? await seen(page, camera, view) : camera.target;
      const goal =
        camera.look === 'whole' || camera.target === undefined
          ? wholeView(view)
          : lookBox(camera.target, camera.look.zoom ?? ZOOM, view);
      const moved = eased((frame - camera.since) / plan.fps / CAMERA_SECONDS);
      shown = between(camera.from, goal, moved);
      const over = cardsAt(step, frame, plan.fps);
      const card = await page.evaluate(drawCards, {
        cards: over.map(cardOf),
        shown,
        press: step.step.press,
      });
      if (step.step.press !== undefined && card.press === undefined) {
        throw new Error(`the card has no “${step.step.press}” on it`);
      }
      pressed = card.press;
      const covered = over.at(-1)?.opacity ?? 0;
      const clearOf =
        step.card !== undefined
          ? card.keep && inPicture(card.keep, shown, view)
          : target && inPicture(target, goal, view);
      const ringed = pressed ?? target;
      const marks: TutorialMarks = {
        shown,
        zoom: view.width / shown.width,
        caption: await captionOf(page, plan, frame, clearOf, view),
        step: stepName && { ...stepName, avoid: clearOf },
        ring: ringed && {
          box: ringed,
          opacity: pressed === undefined ? moved * (1 - covered) : covered,
        },
        touch: act.touch(frame),
        elapsedMs: now.elapsed,
      };
      const scrolled = await page.evaluate(drawTutorial, marks);
      const broken = studio.broken();
      if (broken !== undefined) throw new Error(`the app failed: ${broken}`);
      await options.beforeShot?.(page, frame);
      await options.take(await takePicture(studio, shown, scrolled), frame);
    }
  }
  return { ...camera, from: shown };
}

/** Where what the picture looks at is now, if it is still there. */
async function seen(page: Page, camera: Camera, view: View): Promise<Box | undefined> {
  if (camera.look === 'whole') return undefined;
  const { at, and } = camera.look;
  let all: Box | undefined;
  for (const control of and === undefined ? [at] : [at, and]) {
    const found = locate(page, control);
    // An action may have taken it away: the picture then stays where it was.
    if ((await found.count()) !== 1) return undefined;
    const box = await found.boundingBox();
    if (box === null || !inView(box, view)) return undefined;
    all = all === undefined ? box : union(all, box);
  }
  camera.target = all;
  return all;
}

/**
 * The caption up on `frame`, placed clear of `clearOf` in the picture: the card,
 * or the control being looked at as it will be once the picture has reached it,
 * so that the caption stands still while the picture moves.
 */
async function captionOf(
  page: Page,
  plan: TutorialPlan,
  frame: number,
  clearOf: Box | undefined,
  view: View,
): Promise<TutorialMarks['caption']> {
  const line = lineAt(plan, frame / plan.fps);
  if (line === undefined) return undefined;
  const place = placeCaption({
    frame: view,
    size: await page.evaluate(measureCaption, line.text),
    placement: 'lower-third',
    hard: clearOf === undefined ? [] : [clearOf],
    soft: [],
  });
  if (place === undefined) {
    throw new Error(`“${line.text}”: there is no room for it clear of what it is about`);
  }
  return { text: line.text, box: place.box };
}

/** The picture of the part `shown` of the screen. ⚠️ The browser is asked for it by the page's own top, not the screen's. */
async function takePicture(
  { picture, view }: Studio,
  shown: Box,
  scrolled: Point,
): Promise<Buffer> {
  const { data } = await picture.send('Page.captureScreenshot', {
    format: 'png',
    clip: {
      ...shown,
      x: shown.x + scrolled.x,
      y: shown.y + scrolled.y,
      scale: view.width / shown.width,
    },
  });
  return Buffer.from(data, 'base64');
}

/** What a step does to the page and when, and the finger that is seen doing it. */
interface Actor {
  /** Do what falls on `frame`, before its clock is stepped; whether anything did. */
  readonly before: (frame: number) => Promise<boolean>;
  readonly touch: (frame: number) => TutorialMarks['touch'];
}

async function actor(
  studio: Studio,
  { step, act }: PlannedStep,
  fps: number,
  {
    shown,
    pressed,
    opensList: opening,
  }: {
    /** The part of the page in the picture. */
    readonly shown: () => Box;
    /** The part of the card that is pressed, on the page. */
    readonly pressed: () => Box | undefined;
    /** Whether the tap brings up the drawn list of devices, which the app then waits for. */
    readonly opensList: boolean;
  },
): Promise<Actor> {
  const { page, view } = studio;
  const at = (seconds: number): number => act + Math.round(seconds * fps);
  const none = { touch: () => undefined };
  if (step.bluetooth !== undefined) {
    const change = step.bluetooth;
    return {
      ...none,
      before: async (frame) => {
        if (frame !== act) return false;
        await page.evaluate((asked) => window.__oylCaptureRadio?.change(asked), change);
        return true;
      },
    };
  }
  if (step.scroll !== undefined) {
    const to = step.scroll;
    const element = await (await theOne(page, to)).elementHandle();
    let from: number | undefined;
    const last = at(SCROLL_SECONDS);
    return {
      ...none,
      before: async (frame) => {
        if (element === null || frame <= act || frame > last) return false;
        const share = eased((frame - act) / (last - act));
        from = await element.evaluate(scrollPart, { share, from });
        if (frame === last) {
          const box = await element.boundingBox();
          if (box === null || !inView(box, view)) {
            throw new Error(`${controlName(to)} cannot be scrolled to`);
          }
        }
        return frame === last;
      },
    };
  }
  const control = step.tap ?? step.type?.into ?? step.choose?.from;
  if (control === undefined && step.press === undefined) {
    return { ...none, before: () => Promise.resolve(false) };
  }
  const [press, gone] = [at(PRESS_SECONDS), at(TOUCH_SECONDS)];
  const text = step.type?.text ?? '';
  let finger: { x: number; y: number } | undefined;
  let typed = 0;
  return {
    before: async (frame) => {
      if (control === undefined) {
        const part = pressed();
        if (frame === act && part !== undefined) finger = middle(part);
        if (frame !== gone || !isList(step)) return false;
        await page.evaluate(
          (name) => window.__oylCaptureRadio?.closeList(name),
          step.press === LIST_CLOSE ? undefined : step.press,
        );
        return true;
      }
      if (frame === act) finger = await fingerOn(page, control, shown());
      if (frame === gone) {
        if (opening) await page.evaluate(() => window.__oylCaptureRadio?.openList());
        const { x, y } = await fingerOn(page, control, shown());
        if (step.choose !== undefined) {
          // The list a browser opens is a window of its own, in no picture of
          // the page: the choice is made as if it had been touched in it.
          await locate(page, control).selectOption({ label: step.choose.option });
          return true;
        }
        await page.touchscreen.tap(x, y);
        // The browser leaves its pointer where the touch was, and whatever the
        // app moves under it would light up as if it were touched next.
        await page.mouse.move(-1, -1);
        // Typing is over what the box already holds.
        if (step.type !== undefined) await locate(page, control).selectText();
        return true;
      }
      const due = Math.min(text.length, Math.floor((frame - gone) / fps / KEY_SECONDS + 1e-6));
      if (frame <= gone || due <= typed) return false;
      await page.keyboard.type(text.slice(typed, due));
      typed = due;
      return true;
    },
    touch: (frame) => {
      if (finger === undefined || frame < act || frame >= gone) return undefined;
      const down = Math.min(1, Math.max(0, 1 - Math.abs(frame - press) / Math.max(1, 0.2 * fps)));
      const after = Math.max(0, (frame - press) / Math.max(1, gone - press));
      return {
        at: finger,
        opacity: Math.min(1, (frame - act + 1) / Math.max(1, 0.25 * fps), 1 - after),
        press: down,
        wave: after,
      };
    },
  };
}

const middle = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** The middle of `control`, where a finger touches it; throws where the viewer or the app would miss it. */
async function fingerOn(page: Page, control: Control, shown: Box): Promise<Point> {
  const found = await theOne(page, control);
  const box = await found.boundingBox();
  const at = middle(box ?? { x: -1, y: -1, width: 0, height: 0 });
  if (
    box === null ||
    at.x < shown.x ||
    at.y < shown.y ||
    at.x > shown.x + shown.width ||
    at.y > shown.y + shown.height
  ) {
    throw new Error(
      `${controlName(control)} is out of the picture: scroll to it or look at it first`,
    );
  }
  if (!(await found.evaluate(touchLands, at))) {
    throw new Error(`${controlName(control)} is under something else, so a touch would miss it`);
  }
  return at;
}

/**
 * Why a ride scene's frame may not be filmed: until one of its `steps` has
 * done something it is a capture's frame (`../render-capture.ts` §`frameProblem`);
 * from then to the scene's end, the steps after that one included, the ride may
 * be paused or over, and only its world is asked.
 */
export function rideProblem(
  frame: number,
  now: Omit<Awaited<ReturnType<typeof stepClock>>, 'elapsed'>,
  drawnBefore: number,
  steps: readonly Pick<PlannedStep, 'step' | 'act'>[],
): string | undefined {
  const acted = steps.some(({ step, act }) => actionOf(step) !== undefined && act <= frame);
  if (!acted) return frameProblem(frame, now.ran, drawnBefore, now.snapshot);
  return now.snapshot === undefined || now.snapshot.world === 'realistic'
    ? undefined
    : `tutorial: frame ${String(frame)} was drawn in the stylised world, not the realistic one`;
}

/** What a ride scene is filmed on: `shape`, or its larger one where the scene asks and there is one. */
export function rideShape({ larger }: Pick<RideOf, 'larger'>, shape: Shape): Shape {
  return larger === true ? { ...shape, ratio: shape.larger ?? shape.ratio } : shape;
}

type RideOf = NonNullable<TutorialScene['ride']>;

/** Say which scene and step a failure was in. */
async function inScene<T>(id: string, film: () => Promise<T>): Promise<T> {
  try {
    return await film();
  } catch (error) {
    throw new Error(
      `tutorial: scene ${id}: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    );
  }
}

/** Film every frame of `plan` in the built app. */
export async function filmTutorial(
  plan: TutorialPlan,
  shape: Shape,
  options: FilmOptions,
): Promise<void> {
  const size = { width: shape.width, height: shape.height };
  const drawingAt = (ratio: number) => ({
    look: captionLook({ width: size.width / ratio, height: size.height / ratio }),
    cardStyle: CARD_STYLE,
  });
  /** Start the app on `opened`, and hold its clock. */
  const startApp = async (opened: Page): Promise<void> => {
    await opened.goto(`${CAPTURE_ORIGIN}/`);
    await opened.getByRole('heading', { level: 1 }).first().waitFor();
    await opened.evaluate(installTutorial, drawingAt(shape.ratio));
    await opened.evaluate(() => document.fonts.ready.then(() => undefined));
  };
  const holdApp = async (studio: Studio): Promise<void> => {
    // Held only once the app has started, which it does by the clock being held.
    await settle(studio);
    await studio.page.evaluate((dateMs) => window.__oylCaptureClock?.hold(dateMs), CAPTURE_DATE_MS);
  };
  const page = { dist: options.dist, pixelRatio: shape.ratio, touch: true, before: NO_WORKER };
  /** The browser's app, with a route, a rider's weight and the made-up devices in it. */
  const visit = { ...page, lessMotion: true, before: NO_WORKER + (await radioScript()) };
  const startVisit = async (studio: Studio): Promise<void> => {
    await importRoute(studio.page);
    await setRiderWeight(studio.page);
    // The app started again, so no scene opens on what the setting up left on its screen.
    await studio.page.goto('about:blank');
    await startApp(studio.page);
    await holdApp(studio);
  };
  const openScene = async (
    studio: Studio,
    { paired, before }: TutorialScene,
    open: string,
  ): Promise<void> => {
    if (paired !== undefined) await pairOnly(studio, paired, plan.fps);
    if (before !== undefined) await doBefore(studio, before, plan.fps);
    await openScreen(studio, open, plan.fps);
  };
  await withCapturePage(size, visit, async ({ page: menu }) => {
    const studio = await openStudio(menu, shape);
    const whole = (since: number): Camera => ({
      from: wholeView(studio.view),
      look: 'whole',
      since,
      target: undefined,
    });
    const shared = ({ scene }: PlannedScene): boolean =>
      scene.ride === undefined && scene.app === undefined && scene.apart === undefined;
    if (plan.scenes.some(shared)) await startVisit(studio);
    let camera = whole(0);
    for (const planned of plan.scenes) {
      const { scene } = planned;
      await inScene(scene.id, async () => {
        if (scene.app !== undefined) {
          const phone = { ...page, lessMotion: true, before: NO_WORKER + PHONE_APP };
          await withCapturePage(size, phone, async ({ page: app }) => {
            const stage = await openStudio(app, shape);
            await startApp(app);
            await holdApp(stage);
            await openScreen(stage, scene.open ?? '#/', plan.fps);
            await filmScene(stage, planned, plan, options, whole(planned.first), undefined);
          });
          return;
        }
        if (scene.apart === true) {
          await withCapturePage(size, visit, async ({ page: app }) => {
            const stage = await openStudio(app, shape);
            await startVisit(stage);
            await openScene(stage, scene, scene.open ?? '#/');
            await filmScene(stage, planned, plan, options, whole(planned.first), undefined);
          });
          return;
        }
        if (scene.ride === undefined) {
          if (scene.open !== undefined) {
            camera = whole(planned.first);
            await openScene(studio, scene, scene.open);
          }
          camera = await filmScene(studio, planned, plan, options, camera, undefined);
          return;
        }
        const ride = {
          scene: scene.ride.capture,
          seconds: 1,
          fps: plan.fps,
          ...size,
          out: undefined,
        };
        const from = (scene.ride.from ?? 0) * plan.fps;
        const held = rideShape(scene.ride, shape);
        const riding = { ...page, pixelRatio: held.ratio, screen: scene.ride.screen };
        await withCaptureRide(ride, riding, async ({ page: road, warm }) => {
          const stage = await openStudio(road, held);
          await road.evaluate(installTutorial, drawingAt(held.ratio));
          let { drawn } = warm;
          for (let frame = 1; frame <= from; frame += 1) {
            const now = await stepClock(road, plan.fps);
            const problem = frameProblem(frame, now.ran, drawn, now.snapshot);
            if (problem !== undefined) throw new Error(problem);
            drawn = now.snapshot?.drawn ?? drawn;
          }
          await filmScene(stage, planned, plan, options, whole(planned.first), drawn);
        });
      });
    }
  });
}

/** Each made-up device as the Devices screen has it. */
const DEVICES = [
  { key: 'trainer', name: TRAINER_NAME, pair: 'Pair a smart trainer' },
  { key: 'strap', name: STRAP_NAME, pair: 'Pair a heart rate strap' },
] as const;

/**
 * Leave the made-up devices in `wanted` paired and no others, by the app's own
 * buttons and before anything is filmed, so a scene can start on a screen as a
 * rider would find it later. It leaves the Devices screen after, so the next
 * one opens at its top.
 */
async function pairOnly(studio: Studio, wanted: readonly DeviceKey[], fps: number): Promise<void> {
  const { page } = studio;
  await openScreen(studio, '#/devices', fps);
  await page.evaluate(() => window.__oylCaptureRadio?.change({ trainer: 'ready', strap: 'ready' }));
  for (const { key, name, pair } of DEVICES) {
    const forget = { button: `Forget ${name}` };
    const paired = (): Promise<boolean> =>
      locate(page, forget)
        .count()
        .then((count) => count > 0);
    if ((await paired()) === wanted.includes(key)) continue;
    const button = locate(page, wanted.includes(key) ? { button: pair, nth: 0 } : forget);
    await button.evaluate((element: HTMLElement) => {
      element.click();
    });
    await runFor(studio, fps);
    if ((await paired()) !== wanted.includes(key)) {
      throw new Error(`${name} did not come to be as the scene starts`);
    }
  }
  await goTo(studio, '#/more');
}

/** Do `steps`, off the film, each as a touch would do it: #5011. */
async function doBefore(studio: Studio, steps: readonly BeforeStep[], fps: number): Promise<void> {
  const { page } = studio;
  for (const { open, tap, type, choose, bluetooth, seconds } of steps) {
    if (open !== undefined) await goTo(studio, open);
    if (tap !== undefined) {
      await (
        await theOne(page, tap)
      ).evaluate((element: HTMLElement) => {
        element.click();
      });
    }
    if (type !== undefined) await (await theOne(page, type.into)).fill(type.text);
    if (choose !== undefined) {
      await (await theOne(page, choose.from)).selectOption({ label: choose.option });
    }
    if (bluetooth !== undefined) {
      await page.evaluate((asked) => window.__oylCaptureRadio?.change(asked), bluetooth);
    }
    await runFor(studio, fps);
    for (let second = 0; second < (seconds ?? 0); second += RUN_SECONDS) {
      const frames = Math.min(RUN_SECONDS, (seconds ?? 0) - second) * fps;
      await page.evaluate(runOn, { frames, ms: 1000 / fps, turnEvery: fps });
      await settle(studio);
    }
  }
}

/** How much of a wait is run in one go before the app is left to settle. */
const RUN_SECONDS = 60;

/** In the page: step every clock by `frames`, the event loop given a turn each second of them. */
async function runOn({
  frames,
  ms,
  turnEvery,
}: {
  readonly frames: number;
  readonly ms: number;
  readonly turnEvery: number;
}): Promise<void> {
  const clock = window.__oylCaptureClock;
  for (let frame = 1; frame <= frames; frame += 1) {
    clock?.step(ms);
    // What a reading set going is finished before the next, as it is on a device.
    if (frame % turnEvery === 0) await clock?.settled();
    else await Promise.resolve();
  }
}

/** Run a screen that is not being filmed until it has stopped arriving. */
async function runFor(studio: Studio, fps: number): Promise<void> {
  const frames = Math.max(OPENING_FRAMES, OPENING_SECONDS * fps);
  for (let frame = 0; frame < frames; frame += 1) await advance(studio, fps, true);
}

async function goTo(studio: Studio, open: string): Promise<void> {
  await studio.page.evaluate((hash) => {
    window.location.hash = hash;
  }, open);
  await settle(studio);
}

/** Go to the screen at `open`, and run it until it has stopped arriving. */
async function openScreen(studio: Studio, open: string, fps: number): Promise<void> {
  const { page } = studio;
  await goTo(studio, open);
  await runFor(studio, fps);
  if (!(await page.evaluate((hash) => window.location.hash === hash, open))) {
    throw new Error(`the app does not stay on ${open}`);
  }
}

/** The app a tutorial was made from: its release and the commit, marked where the tree had changes. */
export function madeFrom(repository: string = REPOSITORY): string {
  const git = spawnSync('git', ['describe', '--always', '--dirty', '--exclude', '*'], {
    cwd: repository,
    encoding: 'utf8',
  });
  if (git.status !== 0) throw new Error(`tutorial: git did not name the commit: ${git.stderr}`);
  return `On Your Left ${releaseVersion(repository)} (${git.stdout.trim()})`;
}

/**
 * A capture's encoding, in the colours a video of this size is read as. Left to
 * itself `ffmpeg` writes a screenshot's colours by the rule for small pictures
 * (BT.601) and does not say so, and a player then shows every green too dull.
 */
export function tutorialMp4Args(fps: number, out: string): string[] {
  return [
    ...captureMp4Args(fps, out).slice(0, -1),
    '-vf',
    // Labelled in the filter: a screenshot's own missing labels win over `-color_primaries`.
    'scale=in_range=full:out_range=limited:out_color_matrix=bt709,' +
      'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    out,
  ];
}

/** What {@link renderTutorial} needs beyond the request. */
export interface TutorialOptions {
  readonly dist: string;
  readonly out: string;
  readonly speak: Speak;
  /** Where the host's clips are cut from, for a script that shows one. */
  readonly footage?: Footage | undefined;
  readonly ffmpeg?: string | undefined;
  readonly onFrame?: ((frame: number, of: number) => void) | undefined;
}

/** What a finished tutorial is, file by file. */
export interface TutorialResult {
  readonly mp4: string;
  readonly srt: string;
  readonly transcript: string;
  readonly chapters: string;
  readonly about: string;
  /** A frame of every step, on one picture. */
  readonly sheet: string;
  readonly seconds: number;
}

/** Make `script`'s whole video: speak it, plan it, film it, and put the voice under it. */
export async function renderTutorial(
  script: TutorialScript,
  request: TutorialRequest,
  options: TutorialOptions,
): Promise<TutorialResult> {
  const refuse = (problems: readonly string[]): void => {
    if (problems.length === 0) return;
    throw new Error(`tutorial: the script may not be filmed:\n${problems.join('\n')}`);
  };
  refuse(tutorialProblems(script, CAPTURE_SCENES));
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  if (!hasEncoder(encoders(ffmpeg), 'libx264')) {
    throw new Error('tutorial: this ffmpeg has no libx264, which the H.264 output needs');
  }
  const from = madeFrom();
  const sounds = options.speak(tutorialLines(script));
  const plan = planTutorial(script, sounds.map(soundSeconds), request.fps);
  refuse(planProblems(script, plan));
  const shape = SHAPES[request.shape];
  const wanted = clipsWanted(plan);
  if (wanted.length > 0 && options.footage === undefined) {
    throw new Error('tutorial: the script shows the host, and there is no footage to cut her from');
  }
  const clips = wanted.length > 0 ? options.footage?.(wanted, request.fps, shape) : undefined;
  const file = (extension: string): string =>
    join(options.out, tutorialName(script.id, request, extension));
  const mp4 = file('.mp4');
  const partial = partialName(mp4);
  const track = file('.partial.wav');
  let frames = 0;
  try {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(
      track,
      wavFile(
        narrationTrack(
          plan.lines.flatMap(({ at }, index) => {
            const sound = sounds[index];
            return sound === undefined ? [] : [{ at, sound }];
          }),
          plan.seconds,
        ),
      ),
    );
    const encoder = startEncoder(ffmpeg, tutorialMp4Args(request.fps, partial));
    await encodeInto(encoder, () =>
      filmTutorial(plan, shape, {
        dist: options.dist,
        clip: clips?.frame,
        take: async (png) => {
          await encoder.write(png);
          frames += 1;
          options.onFrame?.(frames, plan.frames);
        },
      }),
    );
  } finally {
    clips?.close();
  }
  finishVideo(partial, mp4, frames, plan.frames, (video, out) => {
    muxVoice(ffmpeg, video, track, { title: script.title, from }, out);
  });
  rmSync(track);

  const result = {
    mp4,
    srt: file('.srt'),
    transcript: file('.transcript.txt'),
    chapters: file('.chapters.txt'),
    about: file('.about.json'),
    sheet: file('.sheet.jpg'),
    seconds: plan.seconds,
  };
  writeFileSync(result.srt, tutorialSrt(plan));
  writeFileSync(result.transcript, tutorialTranscript(script, plan));
  writeFileSync(result.chapters, tutorialChapters(plan));
  writeFileSync(result.about, tutorialAbout(plan, request, from));
  const sheet = spawnSync(ffmpeg, sheetArgs(mp4, sheetFrames(plan), shape, result.sheet), {
    encoding: 'utf8',
  });
  if (sheet.error !== undefined || sheet.status !== 0) {
    throw new Error(`tutorial: the contact sheet failed: ${String(sheet.error ?? sheet.stderr)}`);
  }
  return result;
}
