// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The *Send to Strava* button and what it says once pressed — #5064. Drawn in a
 * row of a ride's own buttons: on its page (`detail/RideActions.tsx`) and on the
 * card shown as it is saved (`ride/RideResultCard.tsx`).
 *
 * What the press does is `send-ride.ts`'s. The message takes a line of its own
 * under the row (`theme.css` §`.oyl-send-ride__said`), and it carries the upload
 * page as a link, because a browser may refuse to open it by itself and because
 * a rider may come back to it.
 */

import { useEffect, useRef, useState, type JSX } from 'react';

import type { ActivityId } from '@onyourleft/store';

import { Button, ButtonLink } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';

import {
  NOT_AFFILIATED_TEXT,
  OPEN_UPLOAD_PAGE_LABEL,
  SEND_RIDE_LABEL,
  sendRide,
  UPLOAD_PAGE_URL,
  type SendRideOutcome,
} from './send-ride';
import type { SendRidePort } from './send-ride-port';

const TONE = { saved: 'success', cancelled: 'info', failed: 'warning' } as const;
const LABEL = { saved: 'Saved', cancelled: 'Not saved', failed: 'Not saved' } as const;

export function SendRide({
  port,
  id,
}: {
  readonly port: SendRidePort;
  readonly id: ActivityId;
}): JSX.Element {
  const [outcome, setOutcome] = useState<SendRideOutcome | undefined>(undefined);
  const [sending, setSending] = useState(false);
  // Read by the press itself: a second press can come before the first one's
  // state has been drawn.
  const busy = useRef(false);
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone the line under the row can be below the screen's edge, and a
    // file that was not saved opens no page to say that anything happened.
    // Optional: jsdom has no layout and no such method.
    said.current?.scrollIntoView?.({ block: 'nearest' });
  }, [outcome]);
  const send = async (): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setOutcome(undefined);
    try {
      setOutcome(await sendRide(port, id));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  return (
    <>
      <Button
        variant="secondary"
        busy={sending}
        unavailable={sending}
        onClick={() => {
          void send();
        }}
      >
        {SEND_RIDE_LABEL}
      </Button>
      {outcome === undefined ? null : (
        <div ref={said} className="oyl-send-ride__said">
          <StatusMessage tone={TONE[outcome.kind]} label={LABEL[outcome.kind]} live>
            {outcome.text}
          </StatusMessage>
          {outcome.kind === 'saved' ? (
            <>
              <ButtonLink variant="secondary" href={UPLOAD_PAGE_URL} external>
                {OPEN_UPLOAD_PAGE_LABEL}
              </ButtonLink>
              <p className="oyl-muted">{NOT_AFFILIATED_TEXT}</p>
            </>
          ) : null}
        </div>
      )}
    </>
  );
}
