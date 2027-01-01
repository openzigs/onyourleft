// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * That the link in the app points at a document that is actually there
 * ([#95](https://github.com/openzigs/onyourleft/issues/95)).
 *
 * ⚠️ **A URL constant is the easiest thing in a codebase to assert vacuously.**
 * `expect(PRIVACY_POLICY_URL).toBe('https://…')` restates the constant and
 * passes whatever it says, including after the file it names has been renamed.
 * So the assertions here are against the FILE SYSTEM: the path resolves to a
 * document in this repository, the URL is built from that path, and the
 * document says the things the Play listing and the Data Safety form claim it
 * says. A rename breaks the first, a hand-edited URL breaks the second, and a
 * policy quietly emptied out breaks the third.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ERASE_ACCOUNT_TEXT } from '../views/EraseAccount';
import { RECOVER_TEXT } from '../views/RecoverAccount';
import {
  ACCOUNT_DELETION_PATH,
  ACCOUNT_DELETION_URL,
  PRIVACY_POLICY_PATH,
  PRIVACY_POLICY_URL,
} from './policy';

/** The repository root, resolved from this file rather than from `cwd`. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const POLICY = join(ROOT, PRIVACY_POLICY_PATH);

describe('the published privacy policy', () => {
  it('is a document that exists at the path the app links to', () => {
    expect(existsSync(POLICY), `${PRIVACY_POLICY_PATH} is missing`).toBe(true);
  });

  it('is the document the URL resolves to, rather than a second copy of the path', () => {
    expect(PRIVACY_POLICY_URL.endsWith(`/${PRIVACY_POLICY_PATH}`)).toBe(true);
    expect(PRIVACY_POLICY_URL.startsWith('https://')).toBe(true);
  });

  it('says what Play is told it says', () => {
    const text = readFileSync(POLICY, 'utf8');
    // Not a word count. Each of these is a claim the Data Safety form makes,
    // and a policy that stopped making one of them would contradict the form
    // while still being a valid Markdown file of the right length.
    // #558: the form now answers approximate location `collected: true` for
    // the map's tile requests, so the policy's old "We collect nothing" opener
    // contradicted it and is gone; what it says instead is who keeps what.
    expect(text).not.toContain('We collect nothing');
    expect(text.replace(/\s+/g, ' ')).toContain(
      'Cloudflare, which runs the tile server for us, keeps a record of each map request — your IP address, the time, and your device or browser type, not which part of the map',
    );
    expect(text.toLowerCase()).toContain('location');
    expect(text.toLowerCase()).toContain('heart rate');
    expect(text).toContain('Last updated:');
  });

  it('says what the one network call does, and whose computer it reaches — #387', () => {
    // The Data Safety form now answers Photos and videos `collected: true`,
    // optional, not shared (`apps/mobile/src/android/data-safety.ts`). A policy
    // that did not say so would contradict the form — and a policy that did
    // not say WHOSE computer would let a reader conclude the app had started
    // uploading to a server of ours.
    const text = readFileSync(POLICY, 'utf8');
    expect(text).toContain('Pictures sent to your own computer');
    expect(text).toContain('on its own the app uploads');
    // By name, and distinguished from the instance this project may one day run.
    expect(text).toContain('That computer is yours, not ours');
    expect(text).toContain('https://github.com/openzigs/onyourleft/issues/7');
    // The honest half: plain http on a home network is not encrypted.
    expect(text).toContain('not encrypted on the way');
    // And the claim the old policy made about the source, which #387 made
    // false, is gone rather than left standing beside the new one.
    expect(text).not.toContain('`sendBeacon` call at all');
  });

  it('names snapshots among what an erase removes and what the account export carries — #1060', () => {
    // ADR 0044 D-5 and D-10: §"Deleting your data" names a side-camera
    // snapshot both ways, read inside that section rather than anywhere in the
    // file, where the side-camera section already says so.
    const text = readFileSync(POLICY, 'utf8');
    const erase = text
      .slice(text.indexOf('## Deleting your data'), text.indexOf('## Children'))
      .replaceAll(/\s+/g, ' ');
    expect(erase).toContain('every picture you kept — side-camera snapshots included —');
    expect(erase).toContain('Deleting a ride deletes its snapshots with it.');
    expect(erase).toContain('includes every picture you kept, snapshots included.');
  });

  it('says what the app’s export is wherever it names the way to one, and what two newer choices do — #5171', () => {
    const passages = readFileSync(POLICY, 'utf8')
      .split(/\n\n|\n(?=- )/)
      .map((each) => each.replaceAll(/\s+/g, ' '));
    const exports = passages.filter((each) =>
      /\*\*Files → (Take everything with you|Export everything)\*\*/.test(each),
    );
    expect(exports.length).toBeGreaterThan(0);
    for (const each of exports) {
      expect(each).toContain(
        'In the Android and iOS apps this is one .zip file. Open it first, then import the ride files inside it.',
      );
    }
    // The manifest carries both (`export-everything.test.ts`).
    expect(passages.join('\n')).toContain(
      "| Your rider's kit colour and your bicycle's paint | chosen by you in Settings, kept with your rides on this device, and in the account export |",
    );
    // #5064: `send-ride.ts` saves a copy, trimmed when there is a zone, and opens one fixed address.
    expect(passages.find((each) => each.startsWith('- **A file you export.**'))).toContain(
      "One button on a ride saves its file and then opens another site's upload page in your browser. If you have set privacy zones, the file is trimmed by them; if you have none, it holds the whole ride. The app sends that site nothing. The site sees what any site you visit sees, and what you give it.",
    );
  });

  it('says what the side-camera link carries — #529 — and, since #530, the pictures', () => {
    // ADR 0033 D-10: the policy changes in the pull request that sends the
    // first link byte, and the words about pictures land with #530. So this
    // pins the section AND the count it made false.
    const text = readFileSync(POLICY, 'utf8');
    expect(text).toContain('A second phone you pair as a side camera');
    // ⚠️ Three since #518, whose hosted question is the third; four since
    // #777, whose instance sign-in is the fourth; five since #1539, whose
    // realistic-world corridor is the fifth (#1104); and FOUR again since
    // #1103, which removed #518's hosted transport from the device. Each count
    // it made false is pinned gone as the one before it was.
    expect(text).toContain('exactly **four** network calls');
    expect(text).not.toContain('exactly **five** network calls');
    expect(text).not.toContain('exactly **three** network calls');
    expect(text).not.toContain('exactly **two** network calls');
    expect(text).not.toContain('exactly **one** network call');
    expect(text).toContain('A pairing lasts one session');
    expect(text).toContain('keeps filming for up to 30 seconds, then stops');
    // #530. The sentence #529 pinned is gone rather than left beside the new
    // ones, because it is false now.
    expect(text).not.toContain('in this version — **no picture**');
    expect(text).toContain('second go from the phone to the tablet');
    // ⚠️ Since #1060 ADR 0044 supersedes D-6 on this path: a picture is SHOWN
    // while the view is on, and one press of Save snapshot keeps one. D-6's
    // "No picture is ever saved on the tablet, shown on its screen …" is false
    // from the build that shows one, so it is pinned gone, not left beside.
    // Compared as prose, so a re-wrapped line is not a failure.
    const flat = text.replaceAll(/\s+/g, ' ');
    expect(flat).not.toContain('No picture is ever saved on the tablet');
    expect(flat).toContain('the tablet shows the picture on its screen');
    expect(flat).toContain('No picture is saved on the tablet unless you press *Save snapshot*');
    // None sent on: a snapshot included (ADR 0044 D-11).
    expect(flat).toContain(
      'It is never sent to your own computer, to a service you chose, or to an instance.',
    );
    // D-7: whoever else is in the picture is on the screen and in a snapshot.
    expect(flat).toContain(
      'Anyone else in the room who is in the picture is shown too, and is in a snapshot you save.',
    );
    // D-12: what Android blocks, and the honest half a browser cannot.
    expect(flat).toContain(
      'screenshots, screen recordings and the app-switcher preview are blocked while a camera picture is on the screen',
    );
    expect(flat).toContain('A browser cannot block them');
    // And the dependency that would report home, disclosed with what stops it.
    expect(text).toContain('contains a usage logger');
    expect(text).toContain('The app blocks it');
    expect(text).not.toContain('No third-party SDK of any kind is linked into the app');
  });
});

describe('the web page for requesting account deletion — #906 item 4', () => {
  const PAGE = join(ROOT, ACCOUNT_DELETION_PATH);
  /** The page's text with its Markdown emphasis and line breaks taken out. */
  const read = (): string => readFileSync(PAGE, 'utf8').replace(/[*_]/g, '').replace(/\s+/g, ' ');

  it('is a document that exists at the path the URL is built from', () => {
    expect(existsSync(PAGE), `${ACCOUNT_DELETION_PATH} is missing`).toBe(true);
    expect(ACCOUNT_DELETION_URL.endsWith(`/${ACCOUNT_DELETION_PATH}`)).toBe(true);
    expect(ACCOUNT_DELETION_URL.startsWith('https://')).toBe(true);
  });

  it('says what Google Play requires of it: the app, both ways to ask, and what is kept', () => {
    const text = read();
    // The app's name as it appears on the store listing, and its package.
    expect(text).toContain('On Your Left');
    expect(text).toContain('dev.openzigs.onyourleft');
    // The in-app path, by the label the button carries, and its confirmation.
    expect(text).toContain(ERASE_ACCOUNT_TEXT.erase);
    expect(text).toContain(ERASE_ACCOUNT_TEXT.confirmErase);
    // The private route: `data-safety.test.ts` holds it to the Data Safety answer's address.
    expect(text).toContain('mailto:');
    // #3982: the project's instances delete only from the app. A rider who
    // lost their device signs in again by the app's own recovery, by the label
    // its button carries; a recovery code is never mailed. Every sender of an
    // email gets the same reply, which says nothing about whether an account
    // exists, since a From address can be forged; no personal data goes by
    // email, and the page says plainly who cannot be helped.
    expect(text).toContain('deletes an account only from the app');
    expect(text).toContain(RECOVER_TEXT.button);
    expect(text).toContain('never email a recovery code');
    expect(text).toMatch(
      /every\s+sender\s+gets\s+the\s+same\s+reply,\s+whether\s+or\s+not\s+an\s+account\s+exists/,
    );
    expect(text).not.toMatch(/established\s+email\s+address/);
    expect(text).toMatch(/no\s+personal\s+data\s+is\s+sent\s+by\s+email/);
    expect(text).toMatch(/so\s+it\s+cannot\s+be\s+deleted\s+and\s+its\s+data\s+cannot\s+be\s+seen/);
    // What is deleted and what is kept, with the device's copy among the kept.
    expect(text).toContain('What is deleted, and what is kept');
    expect(text).toContain('moderation log');
    expect(text).toContain('deletes nothing on your device');
  });

  it('is named by the privacy policy where it says how to delete', () => {
    expect(readFileSync(POLICY, 'utf8')).toContain(ACCOUNT_DELETION_URL);
  });
});
