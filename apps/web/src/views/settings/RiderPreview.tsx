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
  useEffect,
  useId,
  useRef,
  useState,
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
  previewWorld,
  type RiderPreviewChoice,
  type RiderPreviewPicture,
  type RiderPreviewWorld,
} from '../../game/rider-preview';
import { readRealisticWorldChoice } from '../../game/world-preference';
import { isNativeShell, platformCapacitor } from '../../support/capacitor';
import { BICYCLE_WORDS } from './BicyclePanel';

/**
 * Every word the picture says. ⚠️ **Draft wording, waiting for the
 * maintainer's approval** (#5170), and all of it here so that it is one place
 * to change.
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
  /** In a browser that rides in the realistic world. */
  inBrowser:
    'This is your rider in the standard world, without your bicycle’s paint. A browser downloads the realistic one when a ride starts.',
  /** The realistic rider's files could not be read. */
  notLoaded:
    'This is your rider in the standard world, without your bicycle’s paint. The realistic one could not be loaded.',
  none: 'This device cannot show a picture of your rider here. Your choices are saved all the same.',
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

/** The picture, and `children`: the choices it is kept in view of. */
export function RiderPreview({
  body,
  kit,
  paint,
  children,
}: RiderPreviewChoice & { readonly children: ReactNode }): JSX.Element {
  const described = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const picture = useRef<RiderPreviewPicture | undefined>(undefined);
  const turn = useRef(PREVIEW_FIRST_TURN);
  const drag = useRef<{ readonly pointer: number; x: number } | undefined>(undefined);
  const choice = useRef<RiderPreviewChoice>({ body, kit, paint });
  // Read once: neither can change while this screen is open.
  const [chosenRealistic] = useState(() => readRealisticWorldChoice(deviceStorage()));
  const [inShell] = useState(() => isNativeShell(platformCapacitor()));
  const asked = previewWorld(inShell, chosenRealistic);
  const [shown, setShown] = useState<Shown>(() =>
    typeof IntersectionObserver === 'function' ? 'waiting' : 'none',
  );

  useEffect(() => {
    const drawn = canvas.current;
    if (drawn === null || typeof IntersectionObserver !== 'function') return undefined;
    let left = false;
    const gone = (): void => {
      if (!left) setShown('none');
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
      const world = await made.show(choice.current);
      if (!left) setShown((was) => (was === 'none' ? was : world));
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
  }, [asked]);

  useEffect(() => {
    choice.current = { body, kit, paint };
    let stale = false;
    void picture.current?.show(choice.current).then((world) => {
      if (!stale) setShown((was) => (was === 'none' ? was : world));
    });
    return () => {
      stale = true;
    };
  }, [body, kit, paint]);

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
  const said: Readonly<Record<Shown, string | undefined>> = {
    waiting: undefined,
    realistic: undefined,
    stylised: !chosenRealistic ? words.standard : inShell ? words.notLoaded : words.inBrowser,
    none: words.none,
  };
  return (
    <div className="oyl-rider-look" data-oyl-rider-look={shown}>
      {shown === 'none' ? null : (
        <figure className="oyl-rider-look__picture">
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
            ) : (
              <>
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
              </>
            )}
          </div>
          <figcaption id={described}>{words.described({ body, kit, paint })}</figcaption>
        </figure>
      )}
      <div className="oyl-rider-look__choices">
        {said[shown] === undefined ? null : (
          <StatusMessage tone="info">{said[shown]}</StatusMessage>
        )}
        {children}
      </div>
    </div>
  );
}
