// SPDX-License-Identifier: AGPL-3.0-or-later

import type { JSX } from 'react';

import { FullLogo } from '../brand/Brand';
import { APP_VERSION } from '../instance/app-version';
import type { InstancePort } from '../instance/instance-port';
import { PRIVACY_POLICY_URL, SOURCE_CODE_URL } from '../privacy/policy';
import { MAX_DATA_LOSS_SECONDS } from '../recording/recorder';
import { useOffered } from '../shell/offered';
import { hrefFor, routeById } from '../shell/routes';
import {
  buildReleaseChannel,
  CANNOT_SYNC_TEXT,
  releaseChannelText,
  syncOffered,
  type ReleaseChannel,
} from '../support/release-channel';
import { InstancePages } from './InstancePages';
import { useInstanceKnown, whereRidesAreText } from './where-rides-are';

/**
 * What this is and what it is not, in one place a link can point at.
 *
 * The browser limitation is explained on the Devices page, where an athlete
 * meets it. This page carries where the data is — on this device, and on an
 * instance only if the rider connects one and syncs (#1450).
 *
 * ⚠️ **This page has now said three different things about the network, and a
 * reviewer who remembers either of the first two is reading an old file.**
 *
 * 1. It said *"it is why the app works with no network at all"*. That was
 *    **false of the shipped browser build**, measured on 2026-09-19 in this
 *    repository's own pinned Chromium: an offline reload of a loaded tab and an
 *    offline cold start in a fresh context both returned
 *    `net::ERR_INTERNET_DISCONNECTED` and a blank page, because there was no
 *    service worker, no Cache Storage entry and no web app manifest
 *    ([#404](https://github.com/openzigs/onyourleft/issues/404)).
 * 2. #404 replaced it with *"your data is local; the app is not"* — accurate,
 *    and a retreat.
 * 3. ⚠️ **Since #408 it says the strong thing again, and this time a gate
 *    proves it.** `apps/web/browser/offline.browser.spec.ts` loads
 *    `apps/web/dist` in the pinned Chromium with
 *    `BrowserContext.setOffline(true)`, in a browsing context that was closed
 *    and reopened, and asserts the app renders — **with a control**: a resource
 *    outside the precache must fail in the same run, and every offline response
 *    must report `fromServiceWorker`. Without those two a green run would be
 *    indistinguishable from the network never having been switched off.
 *
 * ⚠️ **What has NOT changed is the rule.** #404's header is still the one to
 * obey: *"do not re-strengthen this without a gate that proves it — restoring
 * the claim first is how it went unnoticed the first time."* This was
 * re-strengthened **after** the gate landed and in the same pull request as it,
 * and `AboutView.test.tsx` pins every half of the new wording by string,
 * including the limits: the first visit needs a connection, and the map's
 * background imagery is fetched when it is looked at (ADR 0024 D-2
 * deliberately does not precache a ~19 GB archive).
 *
 * ## If the app closes mid-ride — #411
 *
 * `README.md` §"If the tab closes mid-ride" has stated the bound and the
 * recovery offer since #46 and #212, and no screen said any of it to a rider.
 * This section does, and it states nothing the README does not.
 *
 * ⚠️ **The number is {@link MAX_DATA_LOSS_SECONDS}, imported rather than
 * typed**, because two documents stating one number is how a stale claim
 * ships; `AboutView.test.tsx` also reads the README's sentence and asserts it
 * names the same number, so the third place it is written cannot drift either.
 * ⚠️ **"Up to" is load-bearing** — `recording/recovery.ts` §"What this
 * deliberately does not read": the offered length is start to last checkpoint,
 * read from one small row, so a recording with a hole recovers less. And it
 * claims nothing about any other product (ADR 0009 L1), nothing that needs a
 * server (D6), and never that a ride "cannot be lost".
 *
 * ⚠️ **The privacy policy link is a Play requirement, not a courtesy**
 * ([#95](https://github.com/openzigs/onyourleft/issues/95)). Play's Health
 * Content and Services policy puts an app in scope when health data advances
 * gameplay, and an app in scope must carry the policy link *inside the app* as
 * well as in the listing. This page is where it lives; `privacy/policy.ts` is
 * the one place the URL is written down.
 *
 * Since #965 the page opens with the owner's full logo (`brand/Brand.tsx`);
 * its words are text.
 *
 * ## Which copy of the app this is — #1745
 *
 * In a native app only, a section names the channel the copy came from —
 * Google Play or the direct download, and since #3239 the App Store or
 * TestFlight in the iOS app — read from the build
 * (`support/release-channel.ts`), and says the two cannot update each other
 * and that switching means an uninstall that deletes the rides on the device.
 * A browser has neither channel, so it is not shown there — except in the copy
 * that opens in a browser (#5059), which is a release of its own.
 */
/**
 * Where the data lives, where no instance is offered — #1780, the iOS app's
 * first App Store submission. ⚠️ Draft wording for the owner.
 */
export const ABOUT_DATA_WITHOUT_INSTANCE =
  'On this device. There is no account to create and no server to sign in to, and nothing is ' +
  'uploaded: rides are recorded, stored and read back locally, and they leave this device only ' +
  'when you export them yourself. That is a deliberate choice rather than a missing feature.';

/**
 * What the app sends, where no instance and no camera are offered — #1780.
 * The map's imagery is the one request it makes, and the paragraph above says
 * so. ⚠️ Draft wording for the owner.
 */
export const ABOUT_PRIVACY_WITHOUT_INSTANCE =
  'Nothing is sent to us. There are no analytics, and the app sends your rides, your heart rate ' +
  'or your position nowhere.';

export function AboutView({
  instance,
  nativeShell = false,
  releaseChannel = buildReleaseChannel(),
}: {
  /**
   * The rider's instance, for its own pages (#907): none, and the section is
   * not shown. Since #1450 also asked whether there is one, for where the
   * rides are.
   */
  readonly instance?: InstancePort | undefined;
  /** Running inside a native app rather than a browser — #1450, as History's #1438. */
  readonly nativeShell?: boolean | undefined;
  /** The channel this build was released through — #1745. The build's own, unless a test says otherwise. */
  readonly releaseChannel?: ReleaseChannel | undefined;
}): JSX.Element {
  const instanceKnown = useInstanceKnown(instance);
  // #1780: the iOS app offers no instance and no camera yet, so it says what
  // it does there, and links to neither.
  const offered = useOffered();
  return (
    <>
      <FullLogo />
      {/*
        #1014: each heading and its paragraphs are one group, and the groups
        lie in rows where `main` is wide enough (`theme.css` §"A screen of
        sections") — grouped, so a heading is never in one cell and its
        paragraphs in the next.
      */}
      <div className="oyl-sections">
        <div>
          <h2>Where your data lives</h2>
          {offered.instance && !syncOffered() ? (
            <>
              {/* #5059: this copy cannot sync, and the server this project runs takes no
                rider from it, so neither is offered here. ⚠️ Draft wording for the owner. */}
              <p>
                On this device. You need no account and no server: rides are recorded, stored and
                read back locally. Rides leave this device only when you export them yourself. That
                is a deliberate choice rather than a missing feature.
              </p>
              <p>{CANNOT_SYNC_TEXT}</p>
            </>
          ) : offered.instance ? (
            <>
              {/* #4015: it said "there is no account to create and no server to sign
                in to unless…", which read as if no server existed, and named neither
                kind there is. ⚠️ Draft wording for the owner; `AboutView.test.tsx`
                pins it, and the privacy policy's "Who you are sending it to" (#3515)
                is what it must agree with. */}
              <p>
                On this device. You need no account and no server: rides are recorded, stored and
                read back locally, and nothing is uploaded unless you sync with a server you chose
                to connect to. Rides leave this device only when you export them yourself, or sync
                them with that server. That is a deliberate choice rather than a missing feature.
              </p>
              <p>
                If you want a server, to ride with other people or to keep a copy of your rides,
                there are two kinds. You can run your own, on a computer of yours. Or you can use
                the one this project runs, on a rented server in the United States: it is in a beta,
                by invitation only, for adults in the United States, and the project can read what
                you sync to it.
              </p>
            </>
          ) : (
            <p>{ABOUT_DATA_WITHOUT_INSTANCE}</p>
          )}
          <p>
            Your data is local, and so is the app. The first visit needs a connection, because that
            is when the browser fetches it; after that it keeps its own copy, and opening it in a
            fresh tab with the network off works — recording a ride, riding the trainer game and
            reading your history all do. The exception is the map&rsquo;s background imagery, which
            is fetched from the web when you look at it.
          </p>
          {/* #1450: it said "clearing this browser's site data removes your rides,
            and there is no copy anywhere else", in the Android app too and with an
            instance too. Now History's own sentence, per platform and per instance. */}
          <p>{whereRidesAreText(nativeShell, instanceKnown)}</p>
        </div>

        {nativeShell || releaseChannel === 'web' ? (
          <div>
            <h2>Which copy of the app this is</h2>
            <p>{releaseChannelText(releaseChannel, undefined, offered.instance)}</p>
            {/* #5059: a web page has no store listing to say which version it is,
              and AGPL-3.0 section 6 is about THIS version's source. */}
            {releaseChannel === 'web' && APP_VERSION !== undefined ? (
              <p>
                It is version {APP_VERSION}.{' '}
                <a
                  href={`${SOURCE_CODE_URL}/tree/v${APP_VERSION}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Get this version&rsquo;s source code
                </a>{' '}
                (opens in a new tab).
              </p>
            ) : null}
          </div>
        ) : null}

        <div>
          <h2>If the app closes mid-ride</h2>
          <p>
            A ride is written to this device&rsquo;s storage as it happens, not when you press Stop.
            If the tab is closed, the laptop goes to sleep or the browser discards the page, what
            was recorded up to then is still here.
          </p>
          <p>
            At most {String(MAX_DATA_LOSS_SECONDS)} seconds of a ride can be lost to a crash: the
            recorder saves a checkpoint every few seconds, and the moments since the last one may
            not have been written yet.
          </p>
          <p>
            The next time you open the Ride screen it lists the rides this device is still holding
            and offers each one back: continue it, save what there is to your activities, or discard
            it. Each is offered as up to a length — the time from its start to its last checkpoint —
            because a recording with a gap in it recovers a little less than that. A ride you had
            already finished is offered save and discard but not continue: a finished ride still on
            this device is one whose save failed, and you ended it on purpose.
          </p>
        </div>

        <div>
          <h2>Sensors</h2>
          <p>
            Sensors connect over Bluetooth Low Energy, and only over Bluetooth Low Energy. Whether
            that works depends on the browser rather than on the sensor — the{' '}
            <a href={hrefFor(routeById('devices'))}>Devices page</a> says what yours can do and why.
          </p>
        </div>

        <div>
          <h2>Privacy</h2>
          {offered.instance && offered.sideCamera ? (
            <>
              <p>
                Nothing is sent to us unless you connect to this project&rsquo;s instance. There are
                no analytics, and the app sends your rides, your heart rate or your position nowhere
                {syncOffered() ? ' unless you connect to an instance, as described below' : ''}. The
                one other thing it can send is a picture from the camera, to a computer of your own
                on your own network — and only if you set that computer up on the Camera page,
                switch it on, and press the button that sends the picture. A side camera&rsquo;s
                pictures go there too, as they are taken, only if you also switch that on.
              </p>
              {/* #777, #778: an instance is the one other place something goes, and only
                when the rider connects. ⚠️ Draft wording awaiting the owner's approval
                (#880). `AboutView.test.tsx` pins it. */}
              <p>
                If you <a href={hrefFor(routeById('instance'))}>connect to an instance</a>, it is
                sent this device&rsquo;s public key, the name other riders will see if you type one,
                and your internet address and device or browser type, as any server sees them — and
                nothing else of yours when you connect: no ride, route, position or heart rate.
              </p>
              {/* #778, second pass: rooms shipped (#784, #785), and so did sync (#1195),
                whose disclosure was here before it was. #1327: the sentence no longer
                says sync is not offered yet. `AboutView.test.tsx` pins it. */}
              <p>
                A private room you make or join sends that instance the route of a room you make,
                your power and cadence while you ride, the weight you declare as you join, and a
                race&rsquo;s result.
                {syncOffered() ? (
                  <>
                    {' '}
                    Syncing with it sends your rides, whole, with their positions and heart rate (a
                    ride&rsquo;s name and date go with it), and what else goes with them, sealed on
                    this device for that instance alone; they stay on this device too.
                  </>
                ) : null}
              </p>
            </>
          ) : (
            <p>{ABOUT_PRIVACY_WITHOUT_INSTANCE}</p>
          )}
          <p>
            {/* target="_blank" so that following it inside the Android shell hands
              the URL to the system browser rather than navigating the WebView the
              app is running in. The trailing note is visible text rather than an
              aria-label, because a sighted mouse user gets no warning otherwise. */}
            <a href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">
              Read the full privacy policy
            </a>{' '}
            (opens in a new tab).
          </p>
        </div>

        {instance === undefined ? null : <InstancePages instance={instance} />}

        <div>
          <h2>Licence</h2>
          <p>
            Free and open source. This client is licensed under the GNU Affero General Public
            License, version 3 or later; the packages it is built from are Apache-2.0.
          </p>
          {/* ⚠️ Not a courtesy: AGPL-3.0 section 6 requires whoever conveys object
            code to say where the source is, and ADR 0025 D-7 makes this link a
            CONDITION of the permission a store build ships under. A rider who
            installed from a store has never seen the repository — the same fact
            the Credits link below rests on. `AboutView.test.tsx` pins it. */}
          <p>
            <a href={SOURCE_CODE_URL} target="_blank" rel="noreferrer">
              Get the source code of this app
            </a>{' '}
            (opens in a new tab). You may copy, change and share it under that licence.
          </p>
          {/* ⚠️ This link is the reachable half of an obligation, not a courtesy.
            ADR 0023 D-3 puts the attribution inside the app because CC BY 4.0
            §3(a)(2) judges "a reasonable manner" by the medium, and the medium is
            an APK whose user never sees the repository. `AboutView.test.tsx`
            asserts the link is here for that reason. Since #664 it is also the
            way to the software notices: MIT, ISC, the BSDs and Apache-2.0 all
            ask for their notice to travel with copies, and a store user reaches
            them from here or not at all. */}
          <p>
            The artwork this app ships was made by other people, and so is much of the open-source
            software it is built from. <a href={hrefFor(routeById('credits'))}>Credits</a> says who,
            and under what terms, and carries every software licence notice in full.
          </p>
        </div>
      </div>
    </>
  );
}
