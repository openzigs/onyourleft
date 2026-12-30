// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * *Export*, *Send to Strava* and *Delete* on the ride's own page — #4009, #5064.
 *
 * Until #4009 a ride could be deleted only from its card in the History list
 * and exported only by finding it again in Files' picker. Both are here now,
 * at the head of the page:
 *
 * - **Export** is a link to Files' *Export a ride*, opened on this ride
 *   (`shell/routes.ts` §`hrefForRideExport`). The export itself stays there,
 *   where its format choice and what a file carries are said: this page's
 *   port deliberately cannot read a whole stream set (`detail/store-port.ts`).
 * - **Send to Strava** saves a copy trimmed by the rider's privacy zones and
 *   opens Strava's upload page (`send-ride/SendRide.tsx`). It is here and not in
 *   Files because it is one press with nothing to choose.
 * - **Delete** asks first, in the same words as the list's dialog
 *   (`library/delete-text.ts`), and deletes through the **library's** port —
 *   the one `main.tsx` wraps so that a delete forgets what else was kept about
 *   the ride (`library/store-port.ts` §`forgettingOnDelete`). Where there is no
 *   library port there is no *Delete*, rather than one that cannot work.
 */

import { useRef, useState, type JSX } from 'react';

import { unixSeconds } from '@onyourleft/domain';
import type { ActivityId } from '@onyourleft/store';

import { Button, ButtonLink } from '../design/Button';
import { ConfirmDialog } from '../design/ConfirmDialog';
import type { InstancePort } from '../instance/instance-port';
import { DELETE_FAILED_TEXT, deleteRideText } from '../library/delete-text';
import type { LibraryPort } from '../library/store-port';
import { hrefFor, hrefForRideExport, routeById } from '../shell/routes';
import { SendRide } from '../send-ride/SendRide';
import type { SendRidePort } from '../send-ride/send-ride-port';
import { useInstanceKnown } from '../views/where-rides-are';

export const EXPORT_RIDE_LABEL = 'Export';
export const DELETE_RIDE_LABEL = 'Delete';

export function RideActions({
  id,
  title,
  library,
  instance,
  sendRide,
  onDeleted,
}: {
  readonly id: ActivityId;
  /** The ride's title as the page shows it (`library/ride-title.ts`), for the dialog's question. */
  readonly title: string;
  /** Where the delete goes, or `undefined` for a page with no *Delete*. */
  readonly library?: LibraryPort | undefined;
  /** Asked only whether this device has an instance, for the dialog's second sentence. */
  readonly instance?: InstancePort | undefined;
  /** What *Send to Strava* saves and opens with, or `undefined` for a page without it (#5064). */
  readonly sendRide?: SendRidePort | undefined;
  /**
   * After a confirmed delete has closed its dialog. Left out, the page goes to
   * the History list, where the ride is now under Recently deleted.
   */
  readonly onDeleted?: (() => void) | undefined;
}): JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const deleted = useRef(false);
  const instanceKnown = useInstanceKnown(instance);
  return (
    <div className="oyl-ride-actions">
      <ButtonLink variant="secondary" href={hrefForRideExport(id)}>
        {EXPORT_RIDE_LABEL}
      </ButtonLink>
      {sendRide === undefined ? null : <SendRide port={sendRide} id={id} />}
      {library === undefined ? null : (
        <>
          <Button
            variant="tertiary"
            onClick={() => {
              setConfirming(true);
            }}
          >
            {DELETE_RIDE_LABEL}
          </Button>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={`Delete “${title}”?`}
            confirmLabel="Delete the ride"
            cancelLabel="Keep the ride"
            failureText={DELETE_FAILED_TEXT}
            onConfirm={async () => {
              const now = library.now?.() ?? unixSeconds(Math.floor(Date.now() / 1000));
              // A delete the store refused is said in the dialog, which stays
              // open, rather than closing as though it were done.
              if (
                !(await library.store.moveActivityToRecentlyDeleted(library.athleteId, id, now))
              ) {
                throw new Error('the store holds no such ride');
              }
              deleted.current = true;
            }}
            onClosed={() => {
              if (!deleted.current) {
                return false;
              }
              deleted.current = false;
              if (onDeleted === undefined) {
                window.location.hash = hrefFor(routeById('activities'));
              } else {
                onDeleted();
              }
              return true;
            }}
          >
            <p>{deleteRideText(instanceKnown)}</p>
          </ConfirmDialog>
        </>
      )}
    </div>
  );
}
