// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import {
  cardButtons,
  cardHtml,
  cardWords,
  DRAWING,
  LIST_CLOSE,
  LIST_EMPTY,
  MARK_WORDS,
  SWITCH_WORDS,
  type Card,
} from './tutorial-cards';

const PARTS = {
  title: 'A <title>',
  logo: 'data:logo',
  credits: ['Made by A & B'],
  picture: 'data:picture',
};
const page = (card: Card): HTMLElement => {
  const holder = document.createElement('div');
  holder.innerHTML = cardHtml(card, PARTS);
  return holder;
};
const pressable = (card: Card): string[] =>
  [...page(card).querySelectorAll<HTMLElement>('[data-press]')].map(
    (part) => part.dataset['press'] ?? '',
  );
const list = (...names: string[]): Card => ({ kind: 'devices', names });
const panel: Card = {
  kind: 'panel',
  as: 'phone',
  title: 'Another app',
  lines: ['One & two'],
  button: 'Disconnect',
};

describe('a tutorial’s cards — #5010', () => {
  it('writes words as words, never as part of the page', () => {
    expect(page({ kind: 'title' }).textContent).toBe('A <title>');
    const sly = list('"><img src=x>');
    expect(page(sly).querySelector('img')).toBeNull();
    expect(pressable(sly)).toEqual(['"><img src=x>', LIST_CLOSE]);
  });

  it('can be pressed where it says it can', () => {
    for (const card of [list(), list('Demo trainer'), panel]) {
      expect(pressable(card)).toEqual(cardButtons(card));
    }
    expect(cardButtons({ kind: 'title' })).toEqual([]);
    expect(page(list()).textContent).toContain(LIST_EMPTY);
  });

  it('says of every drawing that it is one, and of nothing else', () => {
    for (const card of [list('Demo trainer'), panel]) {
      expect(page(card).querySelector('.drawing')?.textContent).toBe(DRAWING);
    }
    expect(page({ kind: 'title' }).querySelector('.drawing')).toBeNull();
  });

  it('says a mark in words as well as in colour, and a name not come to yet without one', () => {
    const marks: Card = {
      kind: 'marks',
      items: [{ name: 'A', mark: 'yes' }, { name: 'B', mark: 'no' }, { name: 'C' }],
    };
    expect([...page(marks).querySelectorAll('.item')].map((item) => item.textContent)).toEqual([
      `A${MARK_WORDS.yes}`,
      `B${MARK_WORDS.no}`,
      'C',
    ]);
  });

  it('names the next video and whose work this one shows on the closing card', () => {
    const text = page({ kind: 'next', title: 'Your first ride' }).textContent;
    expect(text).toContain('Next:Your first ride');
    expect(text).toContain('Made by A & B');
  });

  it('keeps a caption off everything but a clip', () => {
    for (const card of [list(), panel, { kind: 'title' }] as Card[]) {
      expect(page(card).querySelectorAll('[data-keep]')).toHaveLength(1);
    }
    const clip = page({ kind: 'clip', clip: 'hello' });
    expect(clip.querySelector('[data-keep]')).toBeNull();
    const credited = page({ kind: 'next', title: 'A' }).querySelector('.credits');
    expect(credited?.hasAttribute('data-keep')).toBe(true);
    expect(clip.querySelector('img')?.getAttribute('src')).toBe('data:picture');
  });

  it('has a switch that says whether it is on, and is pressed by what it is for — #5011', () => {
    const settings = (on: boolean): Card => ({
      kind: 'panel',
      as: 'phone',
      title: 'Settings',
      toggle: { name: 'Blue & tooth', on },
    });
    for (const on of [true, false]) {
      expect(pressable(settings(on))).toEqual(['Blue & tooth']);
      expect(cardButtons(settings(on))).toEqual(['Blue & tooth']);
      const drawn = page(settings(on)).querySelector('.toggle');
      expect(drawn?.textContent).toBe(`Blue & tooth${on ? SWITCH_WORDS.on : SWITCH_WORDS.off}`);
      expect(drawn?.classList.contains('on')).toBe(on);
    }
    expect(cardWords(settings(true))).toEqual(['Settings', 'Blue & tooth']);
  });

  it('ends a set’s last video with the credits and no next one — #5011', () => {
    const text = page({ kind: 'end' }).textContent;
    expect(text).toBe('Made by A & B');
    expect(cardWords({ kind: 'end' })).toEqual([]);
  });

  it('refuses a clip with no picture', () => {
    expect(() =>
      cardHtml({ kind: 'clip', clip: 'hello' }, { ...PARTS, picture: undefined }),
    ).toThrow(/no picture of hello/u);
  });

  it('hands the word rules every word a script put on it', () => {
    expect(cardWords(panel)).toEqual(['Another app', 'One & two', 'Disconnect']);
    expect(cardWords(list('Demo trainer'))).toEqual(['Demo trainer']);
    expect(cardWords({ kind: 'marks', items: [{ name: 'Edge' }] })).toEqual(['Edge']);
    expect(cardWords({ kind: 'next', title: 'A ride' })).toEqual(['A ride']);
  });
});
