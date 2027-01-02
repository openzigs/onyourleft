// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The picture of the rider in Settings — #5170: what it is asked to draw, in
 * which world, and how the rider is turned. No `three` here; what draws it is
 * `three-renderer.ts` §`createRiderPreview`, out of the belts a ride is drawn
 * with.
 */

import type { BicyclePaint, KitColour, RiderBody } from '@onyourleft/store';

import type { RiderMarker } from './port';

/** The choices the picture shows, each undefaulted: the game's own functions say what a missing one is. */
export interface RiderPreviewChoice {
  readonly body: RiderBody | undefined;
  readonly kit: KitColour | undefined;
  readonly paint: BicyclePaint | undefined;
}

/** Which of the game's two worlds the picture's rider is from. */
export type RiderPreviewWorld = 'stylised' | 'realistic';

/** A picture on one canvas. */
export interface RiderPreviewPicture {
  /**
   * Draws `choice`, and answers with the world it was drawn in: the realistic
   * one was asked for and could not be had when it says `'stylised'` then.
   * Of two at once, the last one asked for is drawn, and the other is answered
   * `undefined`: nothing was found out about it.
   */
  readonly show: (choice: RiderPreviewChoice) => Promise<RiderPreviewWorld | undefined>;
  /** Turns the rider to `radians` ({@link previewMarker}). */
  readonly turnTo: (radians: number) => void;
  /** The size the canvas is laid out at. */
  readonly resize: (
    widthCssPixels: number,
    heightCssPixels: number,
    devicePixelRatio: number,
  ) => void;
  /** Frees everything it holds on the GPU, and the context. */
  readonly destroy: () => void;
}

/** What decides the world the picture is drawn in. */
export interface PreviewSituation {
  /** An installed app, whose realistic files are inside it. */
  readonly inShell: boolean;
  /** The realistic world is on in Settings. */
  readonly realisticChosen: boolean;
  /** A ride is being recorded, or is paused. */
  readonly riding: boolean;
}

/**
 * The world the picture is drawn in: the one a ride would be.
 *
 * ⚠️ **In a browser that is a download** (#5305, ADR 0026 D-7), so it never
 * begins during a ride. Which files it asks for is `three-renderer.ts`
 * §`RiderPreviewModels`: every body's, so that the page's host cannot tell
 * which one was chosen (ADR 0123 D-8).
 */
export function previewWorld({
  inShell,
  realisticChosen,
  riding,
}: PreviewSituation): RiderPreviewWorld {
  return realisticChosen && (inShell || !riding) ? 'realistic' : 'stylised';
}

/**
 * The least height of choices left beside a picture that stays over them, in
 * the page's own text size: a heading, its question and a few answers.
 */
export const PREVIEW_CHOICES_ROOM = 14;

/** What the page has, in CSS pixels, and `text`: the size of its text. */
export interface PreviewRoom {
  /** The height the picture and the choices scroll in, clear of what is fixed over it. */
  readonly port: number;
  /** The height of the picture with its buttons and its line of words. */
  readonly picture: number;
  /** The choices stand next to the picture rather than under it. */
  readonly beside: boolean;
  readonly text: number;
}

/**
 * Whether the picture stays in view while the choices scroll. ⚠️ **Asked of
 * the room that is left, never of the window's width**: at large text the
 * picture's words and buttons grow until it covers every choice it is kept
 * beside (WCAG 2.2 SC 1.4.4, 2.4.11). It then scrolls with the page.
 */
export function pictureStays({ port, picture, beside, text }: PreviewRoom): boolean {
  return beside ? picture <= port : port - picture >= PREVIEW_CHOICES_ROOM * text;
}

/** How the rider first stands: three quarters on, riding to the right, the chain toward the viewer. */
export const PREVIEW_FIRST_TURN = Math.PI / 3;

/** How far one press of a turn button turns the rider. */
export const PREVIEW_TURN_STEP = Math.PI / 6;

/** How far dragging a finger across the whole picture turns the rider: half way round. */
export const PREVIEW_DRAG_TURN = Math.PI;

/** Where the cranks stand: the near foot forward and low, as a rider who coasts holds them. */
const PREVIEW_CRANK = -0.35;

/**
 * The rider as a frame of the game carries one: on the ground at the origin,
 * upright, coasting. Faces the viewer (`+z`) at 0 and turns to the viewer's
 * right.
 */
export function previewMarker(turn: number, choice: RiderPreviewChoice): RiderMarker {
  return {
    kind: 'rider',
    x: 0,
    y: 0,
    z: 0,
    headingX: Math.sin(turn),
    headingZ: Math.cos(turn),
    lean: 0,
    bodyLean: 0,
    pedalling: 0,
    rideSeconds: 0,
    crankAngle: PREVIEW_CRANK,
    body: choice.body,
  };
}
