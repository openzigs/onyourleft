// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Film a tutorial — #5009, epic #5008: the real app's own screens, touched,
 * from a script (`tutorial-script.ts`), a frame at a time.
 *
 * The menu scenes are one visit to the built app, in one page, so what a scene
 * pairs is still paired in the next. A `ride` scene is a capture's ride
 * (`../render-capture.ts` §`withCaptureRide`) in a page of its own. Both are
 * filmed by the same loop ({@link filmScene}), on the capture's stepped clock:
 *
 * 1. the step's action, on the frame the plan gives it: a real touch, a real
 *    key press, a real scroll, or a change to the made-up devices;
 * 2. every clock stepped by one frame, and, on a frame that did something, a
 *    wait until the app has read what it needed and stopped changing
 *    ({@link settle}), so how fast the machine is never shows;
 * 3. the marks drawn over the page (`tutorial-page.ts`), and the picture taken.
 *
 * It stops, rather than film something untrue, on a control that is not there,
 * is there twice, or cannot be seen or touched; on a caption with no room; on
 * an error in the app; and on a ride drawn in the stylised world.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CDPSession, Locator, Page } from '@playwright/test';

import { CAPTURE_SCENES } from '../../../src/game/capture-scene';
import { releaseVersion } from '../../app-version/app-version';
import { encodeInto, encoders, startEncoder } from '../../demo/render-video';
import { hasEncoder } from '../../demo/video';
import { CAPTURE_DATE_MS, captureMp4Args } from '../capture-args';
import { placeCaption, type Box, type Point } from '../caption-layout';
import {
  CAPTURE_ORIGIN,
  frameProblem,
  importRoute,
  setRiderWeight,
  withCapturePage,
  withCaptureRide,
} from '../render-capture';
import { finishVideo, partialName } from '../render-script';
import { muxVoice, narrationTrack, soundSeconds, wavFile, type Speak } from './narration';
import { radioScript } from './radio-script';
import type { TutorialRequest } from './tutorial-args';
import { SHAPES, tutorialName, type Shape } from './tutorial-args';
import { between, eased, inPicture, lookBox, wholeView, ZOOM, type View } from './tutorial-camera';
import {
  captionLook,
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
  KEY_SECONDS,
  lineAt,
  planProblems,
  planTutorial,
  PRESS_SECONDS,
  SCROLL_SECONDS,
  TOUCH_SECONDS,
  tutorialChapters,
  tutorialSrt,
  tutorialTranscript,
  type PlannedScene,
  type PlannedStep,
  type TutorialPlan,
} from './tutorial-plan';
import {
  actionOf,
  tutorialLines,
  tutorialProblems,
  type Control,
  type Look,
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

/** Takes the frames, in order. */
export type TakeFrame = (png: Buffer, frame: number) => Promise<void>;

/** What a film needs beyond its plan. */
export interface FilmOptions {
  /** The built app. */
  readonly dist: string;
  readonly take: TakeFrame;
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
  for (const step of planned.steps) {
    const { look } = step.step;
    if (look !== undefined) {
      if (look !== 'whole') {
        const box = await (await theOne(page, look.at)).boundingBox();
        if (box === null || !inView(box, view)) {
          throw new Error(`${controlName(look.at)} is off the screen: scroll to it first`);
        }
      }
      Object.assign(camera, { from: shown, look, since: step.first, target: undefined });
    }
    const act = await actor(studio, step, plan.fps, () => shown);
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
      const target = await seen(page, camera, view);
      const goal =
        camera.look === 'whole' || camera.target === undefined
          ? wholeView(view)
          : lookBox(camera.target, camera.look.zoom ?? ZOOM, view);
      const moved = eased((frame - camera.since) / plan.fps / CAMERA_SECONDS);
      shown = between(camera.from, goal, moved);
      const marks: TutorialMarks = {
        shown,
        zoom: view.width / shown.width,
        caption: await captionOf(page, plan, frame, target, goal, view),
        ring: target === undefined ? undefined : { box: target, opacity: moved },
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
  const found = locate(page, camera.look.at);
  // An action may have taken it away: the picture then stays where it was.
  if ((await found.count()) !== 1) return undefined;
  const box = await found.boundingBox();
  if (box === null || !inView(box, view)) return undefined;
  camera.target = box;
  return box;
}

/**
 * The caption up on `frame`, placed clear of the control being looked at once
 * the picture has reached it, so that it stands still while the picture moves.
 */
async function captionOf(
  page: Page,
  plan: TutorialPlan,
  frame: number,
  target: Box | undefined,
  goal: Box,
  view: View,
): Promise<TutorialMarks['caption']> {
  const line = lineAt(plan, frame / plan.fps);
  if (line === undefined) return undefined;
  const place = placeCaption({
    frame: view,
    size: await page.evaluate(measureCaption, line.text),
    placement: 'lower-third',
    hard: target === undefined ? [] : [inPicture(target, goal, view)],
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
  shown: () => Box,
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
  const control = step.tap ?? step.type?.into;
  if (control === undefined) return { ...none, before: () => Promise.resolve(false) };
  const [press, gone] = [at(PRESS_SECONDS), at(TOUCH_SECONDS)];
  const text = step.type?.text ?? '';
  let finger: { x: number; y: number } | undefined;
  let typed = 0;
  return {
    before: async (frame) => {
      if (frame === act) finger = await fingerOn(page, control, shown());
      if (frame === gone) {
        const { x, y } = await fingerOn(page, control, shown());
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

/** The middle of `control`, where a finger touches it; throws where the viewer or the app would miss it. */
async function fingerOn(
  page: Page,
  control: Control,
  shown: Box,
): Promise<{ x: number; y: number }> {
  const found = await theOne(page, control);
  const box = await found.boundingBox();
  const at = {
    x: (box?.x ?? -1) + (box?.width ?? 0) / 2,
    y: (box?.y ?? -1) + (box?.height ?? 0) / 2,
  };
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
  const look = captionLook({ width: size.width / shape.ratio, height: size.height / shape.ratio });
  const page = { dist: options.dist, pixelRatio: shape.ratio, touch: true, before: NO_WORKER };
  await withCapturePage(
    size,
    { ...page, lessMotion: true, before: NO_WORKER + (await radioScript()) },
    async ({ page: menu }) => {
      const studio = await openStudio(menu, shape);
      const whole = (since: number): Camera => ({
        from: wholeView(studio.view),
        look: 'whole',
        since,
        target: undefined,
      });
      if (plan.scenes.some(({ scene }) => scene.ride === undefined)) {
        await importRoute(menu);
        await setRiderWeight(menu);
        // The app started again, so no scene opens on what the setting up left on its screen.
        await menu.goto('about:blank');
        await menu.goto(`${CAPTURE_ORIGIN}/`);
        await menu.getByRole('heading', { level: 1 }).first().waitFor();
        await menu.evaluate(installTutorial, look);
        await menu.evaluate(() => document.fonts.ready.then(() => undefined));
        // Held only once the app has started, which it does by the clock being held.
        await settle(studio);
        await menu.evaluate((dateMs) => window.__oylCaptureClock?.hold(dateMs), CAPTURE_DATE_MS);
      }
      let camera = whole(0);
      for (const planned of plan.scenes) {
        const { scene } = planned;
        await inScene(scene.id, async () => {
          if (scene.ride === undefined) {
            if (scene.open !== undefined) {
              camera = whole(planned.first);
              await openScreen(studio, scene.open, plan.fps);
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
          await withCaptureRide(ride, page, async ({ page: riding, warm }) => {
            const stage = await openStudio(riding, shape);
            await riding.evaluate(installTutorial, look);
            let { drawn } = warm;
            for (let frame = 1; frame <= from; frame += 1) {
              const now = await stepClock(riding, plan.fps);
              const problem = frameProblem(frame, now.ran, drawn, now.snapshot);
              if (problem !== undefined) throw new Error(problem);
              drawn = now.snapshot?.drawn ?? drawn;
            }
            await filmScene(stage, planned, plan, options, whole(planned.first), drawn);
          });
        });
      }
    },
  );
}

/** Go to the screen at `open`, and run it until it has stopped arriving. */
async function openScreen(studio: Studio, open: string, fps: number): Promise<void> {
  const { page } = studio;
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, open);
  await settle(studio);
  const frames = Math.max(OPENING_FRAMES, OPENING_SECONDS * fps);
  for (let frame = 0; frame < frames; frame += 1) await advance(studio, fps, true);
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

/** What {@link renderTutorial} needs beyond the request. */
export interface TutorialOptions {
  readonly dist: string;
  readonly out: string;
  readonly speak: Speak;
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

  mkdirSync(options.out, { recursive: true });
  const file = (extension: string): string =>
    join(options.out, tutorialName(script.id, request, extension));
  const mp4 = file('.mp4');
  const partial = partialName(mp4);
  const track = file('.partial.wav');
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
  const encoder = startEncoder(ffmpeg, captureMp4Args(request.fps, partial));
  let frames = 0;
  await encodeInto(encoder, () =>
    filmTutorial(plan, SHAPES[request.shape], {
      dist: options.dist,
      take: async (png) => {
        await encoder.write(png);
        frames += 1;
        options.onFrame?.(frames, plan.frames);
      },
    }),
  );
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
    seconds: plan.seconds,
  };
  writeFileSync(result.srt, tutorialSrt(plan));
  writeFileSync(result.transcript, tutorialTranscript(script, plan));
  writeFileSync(result.chapters, tutorialChapters(plan));
  writeFileSync(
    result.about,
    `${JSON.stringify({ title: script.title, madeFrom: from, seconds: plan.seconds, ...request }, null, 2)}\n`,
  );
  return result;
}
