// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What part of the page a tutorial's picture shows — #5009. The page is never
 * laid out again for a zoom: the screenshot is taken of a smaller part of it,
 * drawn larger, so text stays sharp and the app does not know.
 *
 * Pure: no page.
 */

import type { Box } from '../caption-layout';

/** A page's size, in its own pixels. */
export interface View {
  readonly width: number;
  readonly height: number;
}

/** How near a look at a control is where its step does not say. */
export const ZOOM = 1.6;

/** The most of the picture a control may fill, across and down, so its ring and its caption have room. */
export const FILLS_MOST = { width: 0.8, height: 0.55 } as const;

/** The whole page. */
export function wholeView(view: View): Box {
  return { x: 0, y: 0, width: view.width, height: view.height };
}

/** The part of `view` a look at `control` shows: around it, `zoom` nearer or as near as it fits, never past the page's edge. */
export function lookBox(control: Box, zoom: number, view: View): Box {
  const near = Math.max(
    1,
    Math.min(
      zoom,
      (FILLS_MOST.width * view.width) / Math.max(1, control.width),
      (FILLS_MOST.height * view.height) / Math.max(1, control.height),
    ),
  );
  const width = view.width / near;
  const height = view.height / near;
  const within = (middle: number, size: number, most: number): number =>
    Math.min(most - size, Math.max(0, middle - size / 2));
  return {
    x: within(control.x + control.width / 2, width, view.width),
    y: within(control.y + control.height / 2, height, view.height),
    width,
    height,
  };
}

/** A move's share done at `share` of its time: it starts and stops slowly. */
export function eased(share: number): number {
  const at = Math.min(1, Math.max(0, share));
  return at * at * (3 - 2 * at);
}

/** The box `share` of the way from `from` to `to`. */
export function between(from: Box, to: Box, share: number): Box {
  const at = (a: number, b: number): number => a + (b - a) * share;
  return {
    x: at(from.x, to.x),
    y: at(from.y, to.y),
    width: at(from.width, to.width),
    height: at(from.height, to.height),
  };
}

/** Where `box`, on the page, is in the picture that shows `shown` of it, in the page's pixels. */
export function inPicture(box: Box, shown: Box, view: View): Box {
  const zoom = view.width / shown.width;
  return {
    x: (box.x - shown.x) * zoom,
    y: (box.y - shown.y) * zoom,
    width: box.width * zoom,
    height: box.height * zoom,
  };
}
