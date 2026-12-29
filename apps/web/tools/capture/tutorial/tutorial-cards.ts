// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a tutorial shows that is not the app — #5010: the look every video of
 * epic #5008 shares. A step's `card` is drawn over the app's page for as long
 * as the step lasts, by the same loop, on the same clock and under the same
 * captions, so a change here changes every tutorial made after it.
 *
 * | Card | What it is |
 * |---|---|
 * | `clip` | the host, from the film's own footage (`footage.ts`) |
 * | `title` | the logo and the tutorial's title |
 * | `devices` | a drawing of the list a browser or a phone opens to choose from |
 * | `panel` | a drawing of another screen: a system's question, a phone, another app |
 * | `marks` | names in a row, each ticked, crossed or neither yet |
 * | `next` | the closing card: the video to watch after this one |
 * | `end` | the closing card of a set's last video, which names none (#5011) |
 *
 * ⚠️ **A drawing says that it is one** ({@link DRAWING}) and copies nobody's
 * window: the real list belongs to the browser and is never in the picture.
 *
 * Pure: a card is a string of HTML. `tutorial-page.ts` §`drawCards` puts it on
 * the page.
 */

import type { ClipName } from './footage';

export type Card =
  | { readonly kind: 'clip'; readonly clip: ClipName }
  | { readonly kind: 'title' }
  | { readonly kind: 'devices'; readonly names: readonly string[] }
  | {
      readonly kind: 'panel';
      readonly as: 'phone' | 'window';
      readonly title: string;
      readonly lines?: readonly string[];
      /** #5011: a switch and what it is for, pressed by those words. */
      readonly toggle?: { readonly name: string; readonly on: boolean };
      readonly button?: string;
    }
  | {
      readonly kind: 'marks';
      readonly items: readonly { readonly name: string; readonly mark?: 'yes' | 'no' }[];
    }
  | { readonly kind: 'next'; readonly title: string }
  | { readonly kind: 'end' };

/** Written on every drawing, so nobody looks for one in the app. */
export const DRAWING = 'Drawing';
/** The words of the drawn list of devices. */
export const LIST_TITLE = 'Choose your device';
export const LIST_EMPTY = 'Nothing in the list yet';
export const LIST_CLOSE = 'Close';
/** What a mark means, in words beside it, never only a colour. */
export const MARK_WORDS = { yes: 'Can pair', no: 'Cannot pair' } as const;
/** What a drawn switch says of itself. */
export const SWITCH_WORDS = { on: 'On', off: 'Off' } as const;
/** Over the closing card's title. */
export const NEXT = 'Next:';

/** What can be pressed on `card`, by its words. */
export function cardButtons(card: Card): string[] {
  if (card.kind === 'devices') return [...card.names, LIST_CLOSE];
  if (card.kind !== 'panel') return [];
  return [card.toggle?.name, card.button].flatMap((words) => (words === undefined ? [] : [words]));
}

/** The words a script put on `card`. */
export function cardWords(card: Card): string[] {
  switch (card.kind) {
    case 'devices':
      return [...card.names];
    case 'panel':
      return [card.title, ...(card.lines ?? []), ...cardButtons(card)];
    case 'marks':
      return card.items.map(({ name }) => name);
    case 'next':
      return [card.title];
    default:
      return [];
  }
}

/** What a card is drawn from beyond its own words. Pictures are `data:` addresses. */
export interface CardParts {
  /** The tutorial's title. */
  readonly title: string;
  readonly logo: string;
  /** Whose work is in the video, for the closing card. */
  readonly credits: readonly string[];
  /** A clip's picture on this frame. */
  readonly picture: string | undefined;
}

const escaped = (text: string): string =>
  text.replace(/[&<>"]/gu, (sign) => `&#${String(sign.codePointAt(0))};`);

const element = (kind: string, inside: string): string => `<div class="${kind}">${inside}</div>`;
const words = (kind: string, text: string): string => element(kind, escaped(text));
/** A part a finger can press, found by its words. */
const press = (kind: string, text: string): string =>
  `<div class="${kind}" data-press="${escaped(text)}">${escaped(text)}</div>`;

const MARK_LINES = { yes: 'M5 13l5 5L20 6', no: 'M6 6l12 12M18 6L6 18' } as const;
const mark = (which: 'yes' | 'no'): string =>
  `<svg viewBox="0 0 24 24"><path d="${MARK_LINES[which]}"/></svg>`;

/** A switch, which says in words as well as by its place whether it is on. */
const toggle = ({ name, on }: { readonly name: string; readonly on: boolean }): string =>
  `<div class="toggle ${on ? 'on' : 'off'}" data-press="${escaped(name)}">` +
  `${words('name', name)}${words('means', on ? SWITCH_WORDS.on : SWITCH_WORDS.off)}` +
  `${element('track', element('knob', ''))}</div>`;

/** `card` as HTML, for {@link CARD_STYLE}. What no caption may cover has `data-keep`. */
export function cardHtml(card: Card, parts: CardParts): string {
  const keep = (kind: string, inside: string): string =>
    `<div class="${kind}" data-keep>${inside}</div>`;
  const logo = `<img class="logo" src="${parts.logo}">`;
  const credits =
    parts.credits.length === 0
      ? ''
      : keep('credits', parts.credits.map((credit) => words('credit', credit)).join(''));
  switch (card.kind) {
    case 'clip':
      if (parts.picture === undefined) throw new Error(`tutorial: no picture of ${card.clip}`);
      return `<img class="clip" src="${parts.picture}">`;
    case 'title':
      return element('full', keep('stack', logo + words('title', parts.title)));
    case 'next':
      return element(
        'full',
        keep('stack', logo + words('next', NEXT) + words('title', card.title)) + credits,
      );
    case 'end':
      return element('full', keep('stack', logo) + credits);
    case 'devices':
      return element(
        'over',
        keep(
          'window',
          words('drawing', DRAWING) +
            words('heading', LIST_TITLE) +
            (card.names.length === 0
              ? words('line', LIST_EMPTY)
              : card.names.map((name) => press('row', name)).join('')) +
            press('button quiet', LIST_CLOSE),
        ),
      );
    case 'panel':
      return element(
        card.as === 'phone' ? 'full' : 'over',
        keep(
          card.as,
          words('drawing', DRAWING) +
            words('heading', card.title) +
            (card.lines ?? []).map((line) => words('line', line)).join('') +
            (card.toggle === undefined ? '' : toggle(card.toggle)) +
            (card.button === undefined ? '' : press('button', card.button)),
        ),
      );
    case 'marks':
      return element(
        'full',
        keep(
          'marks',
          card.items
            .map(({ name, mark: which }) =>
              element(
                `item ${which ?? 'none'}`,
                words('name', name) +
                  (which === undefined ? '' : mark(which) + words('means', MARK_WORDS[which])),
              ),
            )
            .join(''),
        ),
      );
  }
}

/**
 * How the cards look, in the app's own colours and letters. Every size is a
 * share of the caption's (`em`), so a card fits either shape; the space at the
 * foot is the caption's. ⚠️ A card reaches past the picture by a hair on every
 * side: a zoom is seldom at a whole pixel, and the app would show along an edge.
 */
export const CARD_STYLE = `
.card { position: absolute; left: 0; top: 0; transform-origin: 0 0; opacity: 0;
  font-family: var(--oyl-font-family-display); font-weight: 700; line-height: 1.25;
  color: var(--oyl-color-hud-ink); }
.card * { box-sizing: border-box; }
.clip { position: absolute; left: -2px; top: -2px; width: calc(100% + 4px); height: calc(100% + 4px); }
.full, .over { position: absolute; inset: -2px; padding: 1.6em 1.6em 5.6em;
  display: flex; align-items: center; justify-content: center; }
.full { background: radial-gradient(circle at 50% 35%, var(--oyl-color-hud-zone-band1), var(--oyl-color-hud-surface) 75%); }
.over { background: rgb(0 0 0 / 0.62); }
.stack { display: flex; flex-direction: column; align-items: center; text-align: center; }
.logo { width: 10em; }
.title { margin-top: 0.7em; padding: 0 0.5em; font-size: 1.9em; font-weight: 800; line-height: 1.15;
  text-wrap: balance; border-left: 0.16em solid var(--oyl-color-accent); }
.next { margin-top: 1em; margin-bottom: -0.6em; font-size: 1.2em; color: var(--oyl-color-accent); }
.credits { position: absolute; left: 1.6em; right: 1.6em; bottom: 3.8em; text-align: center; }
/* Upright, a caption is up to three lines, and begins further up. */
@media (orientation: portrait) { .credits { bottom: 7em; } }
.credit { font-size: 0.55em; font-weight: 600; color: var(--oyl-color-hud-ink-muted); }
.window, .phone { display: flex; flex-direction: column; gap: 0.6em; width: 15em; max-width: 100%;
  padding: 1em; background: var(--oyl-color-hud-ink); color: var(--oyl-color-hud-surface);
  border: 0.14em dashed var(--oyl-color-hud-border); border-radius: 0.7em; }
.phone { width: 17em; min-height: 15em; padding: 1.6em 1em; border: 0.45em solid var(--oyl-color-hud-border);
  border-radius: 1.6em; }
.drawing { align-self: flex-start; padding: 0.1em 0.6em; font-size: 0.6em; border-radius: 1em;
  color: var(--oyl-color-hud-ink); background: var(--oyl-color-hud-border); }
.heading { font-size: 1.15em; font-weight: 800; }
.row, .button { padding: 0.55em 0.8em; border-radius: 0.4em; }
.row { background: rgb(0 0 0 / 0.1); }
.button { text-align: center; color: var(--oyl-color-hud-ink); background: var(--oyl-color-hud-surface); }
.phone .button { margin-top: auto; }
.toggle { display: flex; align-items: center; gap: 0.5em; margin-top: 1em; }
.toggle .name { margin-right: auto; font-size: 1.1em; }
.track { width: 3em; padding: 0.2em; border-radius: 2em; background: var(--oyl-color-hud-border); }
.knob { width: 1.3em; height: 1.3em; border-radius: 50%; background: var(--oyl-color-hud-ink); }
.on .track { background: var(--oyl-color-accent); }
.on .knob { margin-left: auto; background: var(--oyl-color-hud-surface); }
.quiet { align-self: flex-end; color: inherit; background: none; border: 0.08em solid currentcolor; }
.marks { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.8em; }
.item { display: flex; flex-direction: column; align-items: center; justify-content: center;
  width: 8.2em; height: 8.2em; border: 0.14em solid var(--oyl-color-hud-border); border-radius: 0.7em;
  background: var(--oyl-color-hud-surface); }
.name { font-size: 1.3em; }
.item svg { width: 2.6em; height: 2.6em; margin: 0.2em; fill: none; stroke: currentcolor; stroke-width: 3;
  stroke-linecap: round; stroke-linejoin: round; }
.means { font-size: 0.85em; }
.yes { border-color: var(--oyl-color-accent); } .yes svg { color: var(--oyl-color-accent); }
.no { border-color: var(--oyl-color-hud-zone5); } .no svg { color: var(--oyl-color-hud-zone5); }
`;
