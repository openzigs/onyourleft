// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a scene of the phone's app is started with — #5010. The app asks
 * `window.Capacitor` whether it is the Android app
 * (`src/support/capacitor.ts`), so a page that is told it is shows the phone's
 * own screens: *"Before Android asks"* and its button, in the app's own words.
 *
 * ⚠️ There is no phone behind it. Whatever the app asks the phone is never
 * answered, which is what a rider sees while Android's own question is up; so a
 * scene goes as far as that question and no further.
 *
 * Source text, handed to the page before the app, and in no build of it.
 */
export const PHONE_APP = `
window.androidBridge = { postMessage() {} };
window.Capacitor = {
  isNativePlatform: () => true,
  getPlatform: () => 'android',
  nativePromise: () => new Promise(() => {}),
  PluginHeaders: [{ name: 'BluetoothLe', methods: [{ name: 'initialize', rtype: 'promise' }] }],
};
`;
