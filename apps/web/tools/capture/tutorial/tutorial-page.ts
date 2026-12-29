// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a tutorial draws over the app, in the page — #5009: the caption, the
 * ring round a control and the mark of a finger; and since #5010 its cards
 * (`tutorial-cards.ts`) and the number and name of the step it is at.
 *
 * All of them are in a closed shadow root beside `body`, so the app's styles do
 * not reach them, no control is found inside them, and the page's own changes
 * can be watched ({@link pageQuiet}) without theirs. Nothing in it takes a
 * press.
 *
 * ⚠️ Each function is handed to the page as source text: it may name nothing
 * outside its own body.
 */

import type { Box, Point } from '../caption-layout';

declare global {
  interface Window {
    __oylTutorial?: {
      readonly root: ShadowRoot;
      changes: number;
      /** The cards' HTML as it was last drawn. */
      readonly cards: string[];
    };
  }
}

/** The least a caption's letters are, as a share of the picture's shorter side: as large on a phone's upright film as on a tablet's. */
export const CAPTION_SHARE = 0.042;

/** How a caption is laid out, in the page's pixels. A card's sizes are shares of its letters. */
export interface CaptionLook {
  readonly fontPx: number;
  readonly mostPx: number;
}

/** How large a caption is in a picture `width` × `height`. */
export function captionLook(view: {
  readonly width: number;
  readonly height: number;
}): CaptionLook {
  return {
    fontPx: Math.min(view.width, view.height) * CAPTION_SHARE,
    mostPx: view.width * (view.width > view.height ? 0.74 : 0.88),
  };
}

/** In the page: make what the tutorial draws with, once a document; `cardStyle` is its cards' style sheet. */
export function installTutorial({
  look,
  cardStyle,
}: {
  readonly look: CaptionLook;
  readonly cardStyle: string;
}): void {
  if (window.__oylTutorial !== undefined) return;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, {
    position: 'fixed',
    inset: '0',
    pointerEvents: 'none',
    zIndex: '2147483647',
  });
  const root = host.attachShadow({ mode: 'closed' });
  const part = (name: string, style: Partial<CSSStyleDeclaration>): HTMLElement => {
    const element = document.createElement('div');
    element.id = name;
    Object.assign(
      element.style,
      { position: 'absolute', left: '0', top: '0', opacity: '0' },
      style,
    );
    return element;
  };
  const cards = document.createElement('style');
  cards.textContent = cardStyle;
  const layers = ['card-under', 'card-over'].map((name) => {
    const layer = part(name, {
      width: `${String(window.innerWidth)}px`,
      height: `${String(window.innerHeight)}px`,
      fontSize: `${String(look.fontPx)}px`,
    });
    layer.className = 'card';
    return layer;
  });
  const ring = part('ring', {});
  const touch = part('touch', { borderRadius: '50%', background: 'var(--oyl-color-hud-ink)' });
  const wave = part('wave', { borderRadius: '50%' });
  const caption = part('caption', {
    boxSizing: 'border-box',
    transformOrigin: '0 0',
    width: 'max-content',
    maxWidth: `${String(look.mostPx)}px`,
    padding: '0.45em 0.8em',
    borderRadius: 'var(--oyl-radius)',
    background: 'var(--oyl-color-hud-surface)',
    color: 'var(--oyl-color-hud-ink)',
    fontFamily: 'var(--oyl-font-family-display)',
    fontWeight: '700',
    fontSize: `${String(look.fontPx)}px`,
    lineHeight: '1.25',
    textAlign: 'center',
    textWrap: 'balance',
    boxShadow: '0 0.15em 0.6em rgb(0 0 0 / 0.45)',
  });
  const step = part('step', {
    transformOrigin: '0 0',
    display: 'flex',
    alignItems: 'center',
    gap: '0.5em',
    padding: '0.3em 0.8em 0.3em 0.3em',
    borderRadius: '2em',
    whiteSpace: 'nowrap',
    background: 'var(--oyl-color-hud-surface)',
    color: 'var(--oyl-color-hud-ink)',
    fontFamily: 'var(--oyl-font-family-display)',
    fontWeight: '700',
    fontSize: `${String(look.fontPx * 0.8)}px`,
    boxShadow: '0 0.15em 0.6em rgb(0 0 0 / 0.45)',
  });
  const number = document.createElement('span');
  Object.assign(number.style, {
    width: '1.7em',
    lineHeight: '1.7em',
    borderRadius: '50%',
    textAlign: 'center',
    fontWeight: '800',
    background: 'var(--oyl-color-accent)',
    color: 'var(--oyl-color-accent-ink)',
  });
  step.append(number, document.createElement('span'));
  root.append(cards, ...layers, ring, wave, touch, step, caption);
  document.documentElement.append(host);
  // A blinking caret is not on the capture's clock.
  const still = document.createElement('style');
  still.textContent = '* { caret-color: transparent !important; }';
  document.head.append(still);
  const state = { root, changes: 0, cards: ['', ''] };
  new MutationObserver(() => {
    state.changes += 1;
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  window.__oylTutorial = state;
}

/** In the page: how large a caption of `text` is. */
export function measureCaption(text: string): { width: number; height: number } {
  const caption = window.__oylTutorial?.root.getElementById('caption');
  if (!caption) throw new Error('tutorial: the page has nothing to draw with');
  caption.textContent = text;
  caption.style.transform = 'none';
  const { width, height } = caption.getBoundingClientRect();
  return { width, height };
}

/** What a frame draws over the page. Places are on the page, but the caption's, which is in the picture. */
export interface TutorialMarks {
  /** What part of the page the picture shows, and how many times larger. */
  readonly shown: Box;
  readonly zoom: number;
  readonly caption: { readonly text: string; readonly box: Box } | undefined;
  /** The step the video is at, in the picture's top right corner; its top left where `avoid`, in the picture, is there. */
  readonly step:
    | { readonly number: number; readonly title: string; readonly avoid: Box | undefined }
    | undefined;
  readonly ring: { readonly box: Box; readonly opacity: number } | undefined;
  /** A finger at `at`: `press` from 0, lifted, to 1, down; `wave` from 0 to 1 as it goes. */
  readonly touch:
    | {
        readonly at: Point;
        readonly opacity: number;
        readonly press: number;
        readonly wave: number;
      }
    | undefined;
  /** How far the page's clock has come, for an animation that never ends. */
  readonly elapsedMs: number;
}

/**
 * In the page: draw `marks`, and bring every animation to where the frame has
 * it: one that ends, to its end, and one that does not, to the clock's time.
 * Answers how far the page is scrolled, which its picture is taken by.
 */
export function drawTutorial(marks: TutorialMarks): Point {
  const root = window.__oylTutorial?.root;
  const part = (name: string): HTMLElement => {
    const found = root?.getElementById(name);
    if (!found) throw new Error('tutorial: the page has nothing to draw with');
    return found;
  };
  for (const animation of document.getAnimations()) {
    const end = animation.effect?.getComputedTiming().endTime;
    if (end === Infinity) {
      animation.pause();
      animation.currentTime = marks.elapsedMs;
    } else {
      animation.finish();
    }
  }
  const unit = Math.min(window.innerWidth, window.innerHeight);
  // A share of the picture's shorter side, on a page drawn `zoom` times larger.
  const px = (share: number): string => `${String((unit * share) / marks.zoom)}px`;
  // ⚠️ A line round a box is a shadow and not a border: the browser rounds a
  // border down to whole pixels of the page, so it would jump as a zoom moves.
  const line = (share: number, colour: string): string => `0 0 0 ${px(share)} var(${colour})`;
  const place = (element: HTMLElement, box: Box): void => {
    Object.assign(element.style, {
      left: `${String(box.x)}px`,
      top: `${String(box.y)}px`,
      width: `${String(box.width)}px`,
      height: `${String(box.height)}px`,
    });
  };

  const caption = part('caption');
  caption.style.opacity = marks.caption === undefined ? '0' : '1';
  if (marks.caption !== undefined) {
    const { text, box } = marks.caption;
    if (caption.textContent !== text) caption.textContent = text;
    const x = marks.shown.x + box.x / marks.zoom;
    const y = marks.shown.y + box.y / marks.zoom;
    caption.style.transform = `translate(${String(x)}px, ${String(y)}px) scale(${String(1 / marks.zoom)})`;
  }

  const step = part('step');
  step.style.opacity = marks.step === undefined ? '0' : '1';
  if (marks.step !== undefined) {
    const { number, title, avoid } = marks.step;
    const [digit, name] = step.children;
    if (digit && digit.textContent !== String(number)) digit.textContent = String(number);
    if (name && name.textContent !== title) name.textContent = title;
    const [width, height] = [step.offsetWidth, step.offsetHeight];
    const [left, top] = [window.innerWidth * 0.05, window.innerHeight * 0.05];
    const right = window.innerWidth - left - width;
    const covers = avoid !== undefined && avoid.x + avoid.width > right && avoid.y < top + height;
    const x = marks.shown.x + (covers ? left : right) / marks.zoom;
    const y = marks.shown.y + top / marks.zoom;
    step.style.transform = `translate(${String(x)}px, ${String(y)}px) scale(${String(1 / marks.zoom)})`;
  }

  const ring = part('ring');
  ring.style.opacity = String(marks.ring?.opacity ?? 0);
  if (marks.ring !== undefined) {
    const out = (unit * 0.006) / marks.zoom;
    const { x, y, width, height } = marks.ring.box;
    place(ring, { x: x - out, y: y - out, width: width + 2 * out, height: height + 2 * out });
    Object.assign(ring.style, {
      borderRadius: px(0.016),
      boxShadow: `${line(0.005, '--oyl-color-accent')}, 0 0 ${px(0.012)} ${px(0.005)} rgb(0 0 0 / 0.7)`,
    });
  }

  const [touch, wave] = [part('touch'), part('wave')];
  touch.style.opacity = String((marks.touch?.opacity ?? 0) * 0.85);
  wave.style.opacity = '0';
  if (marks.touch !== undefined) {
    const around = (size: number): Box => ({
      x: (marks.touch?.at.x ?? 0) - size / 2,
      y: (marks.touch?.at.y ?? 0) - size / 2,
      width: size,
      height: size,
    });
    const finger = (unit * 0.06) / marks.zoom;
    place(touch, around(finger * (1 - 0.25 * marks.touch.press)));
    touch.style.boxShadow = line(0.004, '--oyl-color-hud-surface');
    if (marks.touch.wave > 0) {
      place(wave, around(finger * (0.8 + 1.4 * marks.touch.wave)));
      wave.style.boxShadow = line(0.005, '--oyl-color-hud-ink');
      wave.style.opacity = String(1 - marks.touch.wave);
    }
  }
  return { x: window.scrollX, y: window.scrollY };
}

/** A card as it is drawn on a frame. */
export interface CardDrawing {
  readonly html: string;
  readonly opacity: number;
}

/**
 * In the page: draw `cards`, two at most and the lower first, over the part
 * `shown` of the page that the picture is of, and wait for their pictures.
 * Answers, for the upper one and on the page, what no caption may cover and
 * the part with the words `press`.
 */
export async function drawCards({
  cards,
  shown,
  press,
}: {
  readonly cards: readonly CardDrawing[];
  readonly shown: Box;
  readonly press: string | undefined;
}): Promise<{ readonly keep: Box | undefined; readonly press: Box | undefined }> {
  const root = window.__oylTutorial?.root;
  const layers = ['card-under', 'card-over'].map((name) => root?.getElementById(name));
  const boxOf = (element: Element | null | undefined): Box | undefined => {
    if (!element) return undefined;
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  };
  for (const [index, layer] of layers.entries()) {
    if (!layer) throw new Error('tutorial: the page has nothing to draw with');
    // One alone is the upper.
    const card = cards.length === 1 ? cards[index - 1] : cards[index];
    layer.style.opacity = String(card?.opacity ?? 0);
    layer.style.transform = `translate(${String(shown.x)}px, ${String(shown.y)}px) scale(${String(shown.width / window.innerWidth)})`;
    const html = card?.html ?? '';
    if (window.__oylTutorial && window.__oylTutorial.cards[index] !== html) {
      window.__oylTutorial.cards[index] = html;
      layer.innerHTML = html;
      await Promise.all([...layer.querySelectorAll('img')].map((image) => image.decode()));
    }
  }
  const upper = layers[1];
  // The least box round everything of the card that is to be kept clear.
  const kept = [...(upper?.querySelectorAll('[data-keep]') ?? [])].map((part) =>
    part.getBoundingClientRect(),
  );
  const [left, top] = [
    Math.min(...kept.map((box) => box.left)),
    Math.min(...kept.map((box) => box.top)),
  ];
  const keep = {
    x: left,
    y: top,
    width: Math.max(...kept.map((box) => box.right)) - left,
    height: Math.max(...kept.map((box) => box.bottom)) - top,
  };
  const pressed = [...(upper?.querySelectorAll<HTMLElement>('[data-press]') ?? [])].find(
    (part) => part.dataset['press'] === press,
  );
  return { keep: kept.length === 0 ? undefined : keep, press: boxOf(pressed) };
}

/** In the page: how many times the app has changed what it shows. */
export function pageChanges(): number {
  return window.__oylTutorial?.changes ?? 0;
}

/**
 * In the page: scroll whatever holds `element` so that it is `share` of the way
 * from where `from` was to the middle of the picture; answers where it was at
 * the start, which the caller hands back on the frames after.
 */
export function scrollPart(
  element: Element,
  { share, from }: { readonly share: number; readonly from: number | undefined },
): number {
  let box: Element = document.scrollingElement ?? document.documentElement;
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight) {
      box = at;
      break;
    }
  }
  const start = from ?? box.scrollTop;
  const rect = element.getBoundingClientRect();
  const middle = box.scrollTop + rect.y + rect.height / 2 - window.innerHeight / 2;
  const to = Math.min(box.scrollHeight - box.clientHeight, Math.max(0, middle));
  box.scrollTo({ top: start + (to - start) * share, behavior: 'instant' });
  return start;
}

/** In the page: whether a touch at `at` lands on `element` or something in it. */
export function touchLands(element: Element, at: Point): boolean {
  const hit = document.elementFromPoint(at.x, at.y);
  return hit !== null && (element.contains(hit) || hit.contains(element));
}
