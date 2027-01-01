// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * *Send to Strava*: one press saves the ride's file and opens Strava's own
 * upload page, where the rider picks that file — #5064.
 *
 * ## No integration, and nothing sent
 *
 * There is no Strava API here, no key and no account link. This app hands a file
 * to the rider and an address to their browser, and the address is one constant:
 * nothing about the ride is in it. What Strava receives is what the rider then
 * gives its page.
 *
 * ## The order is the promise
 *
 * The file first, then the page. A file that could not be made or saved, and a
 * rider who left the save screen, open nothing: a page asking for a file nobody
 * has is worse than no page.
 *
 * In the apps *saved* is said only of a file seen on the rider's disk (#5068).
 * One that iOS took and could not be checked opens nothing by itself either: the
 * rider is asked to look at it, and the page is a link beside that.
 *
 * ## The words
 *
 * ADR 0125 is where Strava's name may be used here, and how: the plain word on
 * the button and in the sentences about its page, never a logo, never a claim
 * that the two products are connected, and the non-affiliation sentence beside
 * it. ⚠️ Whether Strava accepts these files is not yet checked (#138), so no
 * sentence here says that it does.
 */

import type { ActivityId } from '@onyourleft/store';

import {
  ActivityExportError,
  RIDE_UNREADABLE_TEXT,
  type ExportFaultCode,
} from '../transfer/export-activity';
import { exportSharedActivity, type SharedExport } from '../transfer/export-shared';
import { FILE_SAVED_TEXT, NOT_SAVED, trySave, type SaveSaid } from '../transfer/save-file';

import type { SendRidePort } from './send-ride-port';

/** Strava's upload page. The whole address, for every ride. */
export const UPLOAD_PAGE_URL = 'https://www.strava.com/upload/select';

export const SEND_RIDE_LABEL = 'Send to Strava';
export const OPEN_UPLOAD_PAGE_LABEL = 'Open Strava’s upload page';

/** ADR 0009 R3's sentence, naming the one product in view. */
export const NOT_AFFILIATED_TEXT =
  'On Your Left is not affiliated with, endorsed by, or derived from Strava.';

/** What is left out, for a rider whose zones took something out. */
export const ZONES_LEFT_OUT_TEXT = 'The parts inside your privacy zones are not in it.';

/** Added when a start or an end with no position was left out (`export-shared.ts`). */
export const UNPLACED_LEFT_OUT_TEXT =
  'The part of this ride before the first recorded position, or after the last, is not in it.';

/**
 * Said for a rider with no privacy zone, before the press and of the file it
 * made (#5287). ⚠️ Not of a ride with no position; an open-world ride has them,
 * on the streets the rider chose, and its file is said to.
 */
export const WHOLE_RIDE_TEXT =
  'The whole ride is in this file, including where it starts and ends.';

/** How a press ended. */
export interface SendRideOutcome {
  readonly said: SaveSaid;
  /** Whether there is a file to give to the page, so that its link is drawn. */
  readonly linked: boolean;
}

const FAULT_TEXT: Readonly<Record<ExportFaultCode, string>> = {
  'no-such-activity': 'This ride is no longer on this device.',
  'no-streams': 'This ride has no recorded readings to put in a file.',
  'all-in-a-zone': 'All of this ride is inside your privacy zones.',
};

/** Said of a browser's, which tells a page no more than that it has the file. */
const BROWSER_HAS_IT = 'Your browser has this ride’s file, and usually saves it in Downloads.';

/** Do what the button says, for one ride, and say how it ended. */
export async function sendRide(port: SendRidePort, id: ActivityId): Promise<SendRideOutcome> {
  let made: SharedExport;
  try {
    made = await exportSharedActivity({
      store: port.store,
      athleteId: port.athleteId,
      activityId: id,
    });
  } catch (error) {
    // The code's own words and never the error's: a message from deeper down
    // may be about a coordinate (ADR 0004 decision D).
    const why =
      error instanceof ActivityExportError ? FAULT_TEXT[error.code] : RIDE_UNREADABLE_TEXT;
    return {
      said: { ...NOT_SAVED.failed, text: `${NOT_SAVED.cancelled.text} ${why}` },
      linked: false,
    };
  }
  const how = await trySave(port.save, made.file);
  if (how === 'cancelled' || how === 'failed' || how === 'damaged') {
    return { said: NOT_SAVED[how], linked: false };
  }
  // ⚠️ Not for an `unchecked` file: the page would cover the words that ask the
  // rider to look at it first. Nor while a ride is being recorded, which it would
  // leave. They get the link.
  if (how !== 'unchecked' && !port.rideInProgress()) port.openPage(UPLOAD_PAGE_URL);
  const said: SaveSaid =
    how === 'chosen'
      ? { tone: 'success', label: 'Saved', text: FILE_SAVED_TEXT }
      : how === 'downloads'
        ? { tone: 'info', text: BROWSER_HAS_IT }
        : NOT_SAVED.unchecked;
  return { said: { ...said, text: `${said.text} ${aboutTheFile(made)}` }, linked: true };
}

function aboutTheFile(made: SharedExport): string {
  return [
    // The name is the one offered. A rider may type another on the save screen,
    // and a system adds “(1)” to one that is taken; neither says so to this app.
    `Its name is “${made.file.fileName}”, unless it was changed as it was saved.`,
    'On Strava’s page, choose that file.',
    ...(made.wholeTrack ? [WHOLE_RIDE_TEXT] : []),
    ...(made.trimmed ? [ZONES_LEFT_OUT_TEXT] : []),
    ...(made.unplacedLeftOut ? [UNPLACED_LEFT_OUT_TEXT] : []),
    // #162: a file that could not hold everything says so.
    ...(made.lost.length === 0 ? [] : [`Not everything fitted in it: ${made.lost.join('; ')}.`]),
  ].join(' ');
}
