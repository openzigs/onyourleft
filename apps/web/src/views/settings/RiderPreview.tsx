// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → You: the rider on their bicycle, beside the choices that dress
 * them — #5170. It is a picture and nothing is chosen with it: it draws what
 * the shell holds, which is only ever what the store said it saved.
 *
 * ⚠️ **The game's renderer is asked for when the picture comes into view**,
 * never with this screen (#240's NFR-4), and leaving the screen gives back the
 * graphics context and all that is on it.
 */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent,
  type ReactNode,
} from 'react';

import { parseBicyclePaint, parseKitColour } from '@onyourleft/store';

import { Button } from '../../design/Button';
import { StatusMessage } from '../../design/StatusMessage';
import { KIT_PALETTE } from '../../game/bicycle';
import { deviceStorage } from '../../game/hud/announce-preference';
import { RIDER_BODY_NAMES, riderBodyFor } from '../../game/rider-body';
import {
  PREVIEW_DRAG_TURN,
  PREVIEW_FIRST_TURN,
  PREVIEW_TURN_STEP,
  pictureStays,
  previewWorld,
  type RiderPreviewChoice,
  type RiderPreviewPicture,
  type RiderPreviewWorld,
} from '../../game/rider-preview';
import { readRealisticWorldChoice } from '../../game/world-preference';
import { isNativeShell, platformCapacitor } from '../../support/capacitor';
import { BICYCLE_WORDS } from './BicyclePanel';

/**
 * Every word the picture says, all of it here so that it is one place to
 * change. The maintainer approved `riding` on 2027-01-01 (#5305) and every
 * other on 2026-12-31 (#5172).
 */
export const RIDER_PREVIEW_WORDS = {
  /** The picture's own description, and the line under it. */
  described: ({ body, kit, paint }: RiderPreviewChoice): string =>
    `${RIDER_BODY_NAMES[riderBodyFor(body)]} rider. Kit: ${KIT_PALETTE[parseKitColour(kit)].name}. ` +
    `Road bike: ${BICYCLE_WORDS.names[parseBicyclePaint(paint)]}.`,
  loading: 'Loading the picture…',
  turnLeft: 'Turn left',
  turnRight: 'Turn right',
  /** In the standard world, where the bicycle has one paint. */
  standard: 'This is your rider in the standard world, where your bicycle’s paint does not show.',
  /** In a browser that rides in the realistic world, while a ride is on. */
  riding:
    'This is your rider in the standard world, without your bicycle’s paint. The realistic one is not downloaded during a ride.',
  /** The realistic rider's files could not be read. */
  notLoaded:
    'This is your rider in the standard world, without your bicycle’s paint. The realistic one could not be loaded.',
  /** For whatever reason, on this device or this time: so it gives none, and says nothing of the store. */
  none: 'The picture of your rider cannot be shown here.',
} as const;

/** What the picture is doing: nothing yet, showing a world's rider, or not to be had. */
type Shown = 'waiting' | RiderPreviewWorld | 'none';

/** Draws on `canvas`, or answers `undefined` where nothing can. */
async function pictureOn(
  canvas: HTMLCanvasElement,
  world: RiderPreviewWorld,
): Promise<RiderPreviewPicture | undefined> {
  // ⚠️ Named here and not kept whole: `main.tsx` §`loadGameRenderer` says why (#4783).
  const { createRiderPreview } = await import('../../game/three-renderer');
  return createRiderPreview(canvas, world);
}

/** Where a picture that stays in view leaves the choices. */
interface Held {
  readonly stays: boolean;
  /** How far down the picture reaches over the choices, in CSS pixels: 0 beside them. */
  readonly covers: number;
}
const LOOSE: Held = { stays: false, covers: 0 };

/** Pixels out of a computed length, and 0 for `auto`. */
const pixels = (length: string): number => Number.parseFloat(length) || 0;

/** Whether `picture` can stay in view of `choices` as the page is laid out now. @see pictureStays */
function heldNow(picture: HTMLElement, choices: HTMLElement): Held {
  const root = document.documentElement;
  const page = getComputedStyle(root);
  let pane = picture.parentElement;
  while (pane !== null && !/^(auto|scroll)$/.test(getComputedStyle(pane).overflowY)) {
    pane = pane.parentElement;
  }
  const top = pixels(getComputedStyle(picture).top);
  // The page's own scroll padding is what it says is fixed over it: the navigation, on a phone.
  const port =
    pane === null || pane === root || pane === document.body
      ? window.innerHeight - pixels(page.scrollPaddingBottom)
      : pane.clientHeight;
  const box = picture.getBoundingClientRect();
  const beside = choices.getBoundingClientRect().left >= box.right;
  const room = { port: port - top, picture: box.height, beside, text: pixels(page.fontSize) };
  if (!pictureStays(room)) return LOOSE;
  return { stays: true, covers: beside ? 0 : Math.ceil(top + box.height) };
}

export interface RiderPreviewProps extends RiderPreviewChoice {
  /** Whether a ride is being recorded or is paused, now. Absent where none can be. */
  readonly rideInProgress?: (() => boolean) | undefined;
  /** The choices the picture is kept in view of. */
  readonly children: ReactNode;
}

/** The picture, and `children`: the choices it is kept in view of. */
export function RiderPreview({
  body,
  kit,
  paint,
  rideInProgress,
  children,
}: RiderPreviewProps): JSX.Element {
  const described = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const figure = useRef<HTMLElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const reason = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  const [held, setHeld] = useState(LOOSE);
  const picture = useRef<RiderPreviewPicture | undefined>(undefined);
  const turn = useRef(PREVIEW_FIRST_TURN);
  const drag = useRef<{ readonly pointer: number; x: number } | undefined>(undefined);
  const choice = useRef<RiderPreviewChoice>({ body, kit, paint });
  // Read once: none of them changes on this screen but a ride that ends, and
  // the picture is then the realistic one the next time it is opened.
  const [situation] = useState(() => ({
    inShell: isNativeShell(platformCapacitor()),
    realisticChosen: readRealisticWorldChoice(deviceStorage()),
    riding: rideInProgress?.() ?? false,
  }));
  const asked = previewWorld(situation);
  const [{ shown, answers }, setPicture] = useState<{
    readonly shown: Shown;
    /** Whether it came to that after the rider made a choice here, and not as the page opened. */
    readonly answers: boolean;
  }>(() => ({
    shown: typeof IntersectionObserver === 'function' ? 'waiting' : 'none',
    answers: false,
  }));
  const chosen = useRef(false);

  const none = shown === 'none';
  // What was drawn, once it is known: an answer about a choice made over since says nothing.
  const tell = useCallback((world: RiderPreviewWorld | undefined): void => {
    if (world === undefined) return;
    const answers = chosen.current;
    setPicture((was) =>
      was.shown === 'none' || was.shown === world ? was : { shown: world, answers },
    );
  }, []);

  // A turn button that goes takes focus with it: to the reason, which reading
  // it out says once. A rider who is anywhere else is left there: focus that was
  // lost is on the body by now, and focus that has since moved on is not.
  useLayoutEffect(() => {
    const lost = hadFocus.current && document.activeElement === document.body;
    if (none && lost) reason.current?.focus();
  }, [none]);

  // Its height follows its words, the text's size and the window's: measured, and again when one changes.
  useLayoutEffect(() => {
    const over = figure.current;
    const under = choices.current;
    if (none || over === null || under === null) return undefined;
    const measure = (): void => {
      const now = heldNow(over, under);
      setHeld((was) => (was.stays === now.stays && was.covers === now.covers ? was : now));
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(over);
    sizes.observe(under);
    window.addEventListener('resize', measure);
    return () => {
      sizes.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [none]);

  useEffect(() => {
    const drawn = canvas.current;
    if (drawn === null || typeof IntersectionObserver !== 'function') return undefined;
    let left = false;
    const gone = (): void => {
      if (left) return;
      hadFocus.current = figure.current?.contains(document.activeElement) ?? false;
      setPicture({ shown: 'none', answers: false });
    };
    const size = new ResizeObserver(() => {
      picture.current?.resize(drawn.clientWidth, drawn.clientHeight, window.devicePixelRatio);
    });
    const open = async (): Promise<void> => {
      const made = await pictureOn(drawn, asked);
      if (left) {
        made?.destroy();
        return;
      }
      if (made === undefined) {
        gone();
        return;
      }
      picture.current = made;
      made.turnTo(turn.current);
      size.observe(drawn);
      tell(await made.show(choice.current));
    };
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      open().catch(gone);
    });
    seen.observe(drawn);
    // A context the system took back: the picture is gone, and the choices are not.
    drawn.addEventListener('webglcontextlost', gone);
    return () => {
      left = true;
      seen.disconnect();
      size.disconnect();
      drawn.removeEventListener('webglcontextlost', gone);
      picture.current?.destroy();
      picture.current = undefined;
    };
  }, [asked, tell]);

  useEffect(() => {
    choice.current = { body, kit, paint };
    void picture.current?.show(choice.current).then(tell);
  }, [body, kit, paint, tell]);

  function turnBy(radians: number): void {
    turn.current += radians;
    picture.current?.turnTo(turn.current);
  }

  function dragged(event: PointerEvent<HTMLCanvasElement>): void {
    const held = drag.current;
    if (held?.pointer !== event.pointerId) return;
    const across = event.clientX - held.x;
    held.x = event.clientX;
    turnBy((across / event.currentTarget.clientWidth) * PREVIEW_DRAG_TURN);
  }

  function released(): void {
    drag.current = undefined;
  }

  const words = RIDER_PREVIEW_WORDS;
  // ⚠️ What is known before the picture is there is said, and its buttons are
  // there, before it: neither the choices nor the order Tab reaches them in
  // may change under a rider because a picture has finished loading.
  function note(): string | undefined {
    if (none) return words.none;
    if (asked === 'realistic') return undefined;
    return situation.realisticChosen ? words.riding : words.standard;
  }
  const said = note();
  const failed = asked === 'realistic' && shown === 'stylised';
  const notLoaded = <StatusMessage tone="info">{words.notLoaded}</StatusMessage>;
  return (
    <div
      className="oyl-rider-look"
      data-oyl-rider-look={shown}
      data-oyl-rider-failed={failed}
      data-oyl-rider-stays={!none && held.stays}
      style={{ '--oyl-rider-look-covers': `${String(none ? 0 : held.covers)}px` } as CSSProperties}
    >
      {none ? null : (
        <figure ref={figure} className="oyl-rider-look__picture">
          <div className="oyl-rider-look__stage">
            <canvas
              ref={canvas}
              role="img"
              aria-labelledby={described}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { pointer: event.pointerId, x: event.clientX };
              }}
              onPointerMove={dragged}
              onPointerUp={released}
              onPointerCancel={released}
            />
            {shown === 'waiting' ? (
              <p className="oyl-rider-look__loading">{words.loading}</p>
            ) : null}
            {/* Its room is laid out from the start, unseen and unread, and the picture has it
                until the note is wanted: the choices may not move then either (#5305). The note
                is said where it answers a choice, in a live region that was there before it, and
                not where the page opened with it (`StatusMessage` §`live`). */}
            {asked === 'realistic' ? (
              <>
                <div
                  className="oyl-rider-look__room"
                  style={{ visibility: 'hidden' }}
                  aria-hidden="true"
                >
                  {notLoaded}
                </div>
                <div className="oyl-rider-look__failed" role="status">
                  {failed && answers ? notLoaded : null}
                </div>
                {failed && !answers ? (
                  <div className="oyl-rider-look__failed">{notLoaded}</div>
                ) : null}
              </>
            ) : null}
            <div className="oyl-rider-look__turns">
              <Button
                variant="secondary"
                onClick={() => {
                  turnBy(-PREVIEW_TURN_STEP);
                }}
              >
                {words.turnLeft}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  turnBy(PREVIEW_TURN_STEP);
                }}
              >
                {words.turnRight}
              </Button>
            </div>
          </div>
          <figcaption id={described}>{words.described({ body, kit, paint })}</figcaption>
        </figure>
      )}
      <div
        ref={choices}
        className="oyl-rider-look__choices"
        onChange={() => {
          chosen.current = true;
        }}
      >
        {said === undefined ? null : (
          <div ref={reason} tabIndex={none ? -1 : undefined} className="oyl-rider-look__note">
            <StatusMessage tone="info">{said}</StatusMessage>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
