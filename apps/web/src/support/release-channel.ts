// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which channel this copy of the app came from — #1745, and the iOS app's
 * since #3239.
 *
 * The app reaches riders two ways: Google Play, from the App Bundle, and the
 * direct download, the APK attached to a GitHub Release. Play re-signs what it
 * serves with Google's app signing key and the APK is signed with the upload
 * key, so **the two cannot update each other**, and moving between them means
 * uninstalling — which deletes the rides on the device
 * (`apps/mobile/RELEASE.md` §11). A rider can only act on that if the app says
 * which one they have.
 *
 * ⚠️ **Read from the build, never typed.** `.github/workflows/release.yml`
 * builds the web client once per channel with `VITE_OYL_RELEASE_CHANNEL` set,
 * and packages the `direct` build into the APK and the `play` build into the
 * App Bundle. A build that sets nothing — an instance's own page, `cap run` on a
 * developer's machine — reads as `undefined`, and the About page says so rather
 * than guessing.
 */

import { platformCapacitor, shellKind, type ShellKind } from './capacitor';

export type ReleaseChannel = 'play' | 'direct' | 'app-store' | 'testflight' | 'web';

/**
 * Every name {@link readReleaseChannel} accepts. #3239 added the iOS app's two:
 * `app-store` and `testflight`, which the iOS release build sets (#1778). #5059
 * added `web`, the copy that opens in a browser, which `vite build --mode
 * web-app` sets itself (`tools/web-app/web-app-build.ts`).
 */
const RELEASE_CHANNELS: readonly ReleaseChannel[] = [
  'play',
  'direct',
  'app-store',
  'testflight',
  'web',
];

/** The bundler environment this reads, named so a test can supply it. */
export interface ReleaseChannelEnvironment {
  readonly VITE_OYL_RELEASE_CHANNEL?: string | undefined;
}

/**
 * The channel a build was made for. Anything but the five names reads as none,
 * so a misspelt value in the workflow says "not a release" rather than
 * claiming a channel.
 */
export function readReleaseChannel(
  environment: ReleaseChannelEnvironment,
): ReleaseChannel | undefined {
  const value = environment.VITE_OYL_RELEASE_CHANNEL?.trim();
  return RELEASE_CHANNELS.find((channel) => channel === value);
}

/** Read the real bundler environment. */
export function buildReleaseChannel(): ReleaseChannel | undefined {
  return readReleaseChannel({
    VITE_OYL_RELEASE_CHANNEL: import.meta.env.VITE_OYL_RELEASE_CHANNEL as string | undefined,
  });
}

/**
 * Whether this copy can sync rides with an instance — #5059: every copy but the
 * one that opens in a browser, which is offered no encrypted feature (ADR 0047
 * D-11, `instance/instance-pin.ts` §`sealedBuildOffered`), and sync is one.
 *
 * ⚠️ **Asked where a sentence speaks of a sync**, as it is drawn, so that this
 * copy never says a server has, or will have, a rider's rides. A new such
 * sentence asks it too: `no-sync-in-this-copy.a11y.test.tsx` reads every screen.
 */
export function syncOffered(): boolean {
  return buildReleaseChannel() !== 'web';
}

/** What that copy says of it, where it says anything: the privacy policy's own words. */
export const CANNOT_SYNC_TEXT = 'This copy cannot sync your rides with an instance.';

const SWITCHING =
  'Moving from one to the other means uninstalling this app first, and uninstalling deletes the ' +
  'rides on this device — export them, or sync them with an instance, before you switch.';

/**
 * The iOS app's sentence on moving between its two channels — #3239. Nothing
 * here claims what installing one over the other keeps: that is Apple's to
 * decide and is not measured. ⚠️ **Draft wording for the owner.**
 */
function iosSwitching(instanceOffered: boolean): string {
  // #1780: where the iOS app offers no instance, it does not point at one.
  return instanceOffered
    ? 'Export your rides, or sync them with an instance, before you move from one to the other.'
    : 'Export your rides before you move from one to the other.';
}

/**
 * What the About page tells a rider in a native app, or in the copy that opens
 * in a browser (#5059), about where their copy came from.
 *
 * @param kind which native shell (#3239), read from the real Capacitor global
 * unless a caller says: it decides only what a build with no channel says,
 * because a channel already names its own platform.
 * @param instanceOffered whether the iOS sentences may name an instance (#1780):
 * the iOS app hides it, and a sentence must not point at a hidden feature.
 */
export function releaseChannelText(
  channel: ReleaseChannel | undefined,
  kind: ShellKind | undefined = shellKind(platformCapacitor()),
  instanceOffered = true,
): string {
  const IOS_SWITCHING = iosSwitching(instanceOffered);
  switch (channel) {
    case 'app-store':
      return (
        'This copy was installed from the App Store. Test builds of the app come through ' +
        `TestFlight instead. ${IOS_SWITCHING}`
      );
    case 'testflight':
      return (
        'This copy is a test build, installed through TestFlight rather than the App Store. ' +
        IOS_SWITCHING
      );
    case 'play':
      return (
        'This copy was installed from Google Play. The app is also offered as a direct download, ' +
        'an APK file from its releases on GitHub, and the two cannot update each other, because ' +
        `each is signed with a different key. ${SWITCHING}`
      );
    case 'direct':
      return (
        'This copy is the direct download: an APK file, installed from outside Google Play. The ' +
        'copy on Google Play and this one cannot update each other, because each is signed with a ' +
        `different key. ${SWITCHING}`
      );
    case 'web':
      // ⚠️ Draft wording for the owner (#5059).
      return (
        'This is the copy that opens in a browser, at this address. The apps from the App Store ' +
        'and Google Play keep their own rides and cannot see the ones here. To move your rides to ' +
        'one of them, export them here and import them there.'
      );
    case undefined:
      if (kind === 'ios') {
        return (
          'This copy was not built by a release, so it is neither the App Store copy nor a ' +
          `TestFlight build. ${
            instanceOffered
              ? 'Export your rides, or sync them with an instance, before you'
              : 'Export your rides before you'
          } replace it with one of them.`
        );
      }
      return (
        'This copy was not built by a release, so it is neither the Google Play copy nor the ' +
        'direct download, and neither of those can update it. Moving to one of them means ' +
        'uninstalling this app first, and uninstalling deletes the rides on this device — export ' +
        'them, or sync them with an instance, before you switch.'
      );
  }
}
