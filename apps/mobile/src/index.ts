// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the Android shell offers the client that runs inside it.
 *
 * ⚠️ **This file is why `apps/mobile` is no longer an island.** Until it
 * existed the package declared no `exports` at all, so nothing could import it —
 * and since `capacitor.config.ts` sets `webDir: '../web/dist'`, the shell
 * shipped a web build that had no way to reach the native transport #87 wrote.
 * The app could not pair with anything on Android. `apps/web` now depends on
 * this package and reaches for it **only when it detects it is running inside
 * the shell** (`support/capacitor.ts`), so the browser build never loads a line
 * of it.
 *
 * The dependency direction — an app depending on another app — is unusual and is
 * permitted deliberately: `eslint.config.js`'s boundary rule allows
 * `app → app | package` and forbids only `package → app`. What would be wrong is
 * the reverse of what happens here, and it is worth saying why this way round is
 * right. `apps/mobile` holds the **Android platform code**: the Gradle project,
 * the foreground service, the permission wording, and the BLE adapter. It builds
 * no bundle of its own. `apps/web` is the one client, and on Android it needs a
 * platform adapter — exactly as it needs `packages/sensors/web-bluetooth` in a
 * browser. Naming this package from there is the same relationship #40's
 * transport already has, with a different platform on the other end.
 */

export { createCapacitorTransport, INITIALIZE_ANSWER_WINDOW, systemClock } from './ble/transport';
export type {
  CapacitorPlatform,
  CapacitorRememberedDevice,
  CapacitorTransportOptions,
  Schedule,
} from './ble/transport';
export { capacitorBlePort } from './ble/ble-client';
export { createCapacitorFitnessMachineChannel } from './ble/fitness-machine-channel';
export { readCapacitorFitnessMachine } from './ble/fitness-machine';
export type { CapacitorFitnessMachine } from './ble/fitness-machine';
export { readCapacitorResolvedUuids } from './ble/resolved-uuids';
export { readCapacitorSignal } from './ble/signal';
export {
  CHOOSER_DEADLINE,
  CONTROLLER_CALL_DEADLINE,
  createCapacitorOpenBikeControlClient,
} from './ble/open-bike-control-client';
export type {
  CapacitorControllerConnection,
  CapacitorControllerStep,
  CapacitorOpenBikeControlClient,
  CapacitorOpenBikeControlOptions,
} from './ble/open-bike-control-client';
export type {
  CapacitorBlePort,
  PluginDevice,
  PluginDeviceRequest,
  PluginService,
} from './ble/plugin-port';
export {
  ANDROID_ASKS_FOR_CAMERA_AT_START,
  ANDROID_CAMERA_DENIED,
  ANDROID_CAMERA_MANIFEST,
} from './camera/camera';
export type { CameraPermissionNotice } from './camera/camera';
export { mayShowDeviceList, permissionNotice } from './permission/notice';
export { openCapacitorSettings } from './permission/settings';
export type { SettingsPage } from './permission/settings';
export { ANALYSIS_READ_TIMEOUT_MILLISECONDS, capacitorAnalysisPost } from './http/analysis-http';
export type { AnalysisPostReply, AnalysisPostRequest } from './http/analysis-http';
export { capacitorSplashScreenPlugin, hideCapacitorSplashScreen } from './launch/splash-screen';
export type { LaunchSplashPlugin } from './launch/splash-screen';
export {
  capacitorSecureWindowPlugin,
  setCapacitorSecureWindow,
} from './secure-window/secure-window';
export type { SecureWindowPlugin } from './secure-window/secure-window';
export {
  capacitorSensitiveClipboardPlugin,
  copySensitive,
} from './sensitive-clipboard/sensitive-clipboard';
export type { SensitiveClipboardPlugin } from './sensitive-clipboard/sensitive-clipboard';
export { capacitorSaveFilePlugin, openShellFile, saveFileInShell } from './save-file/save-file';
export type { SaveFilePlugin, ShellFile, ShellSaved } from './save-file/save-file';
export {
  capacitorOtherPlayer,
  capacitorOtherPlayerPlugin,
  OTHER_PLAYER_CALL_DEADLINE_MILLISECONDS,
} from './other-player/other-player';
export type {
  CapacitorOtherPlayer,
  OtherPlayerKey,
  OtherPlayerPlugin,
} from './other-player/other-player';
export {
  AUTOPLAY_CALL_DEADLINE_MILLISECONDS,
  capacitorAutoplayAllowed,
  capacitorAutoplayPlugin,
} from './autoplay/autoplay';
export type { AutoplayPlugin } from './autoplay/autoplay';
export {
  capacitorRecordingServicePlugin,
  recordingServiceKeepAlive,
  recordingServiceNotificationPermission,
} from './recording/recording-service';
export type {
  NotificationPermissionState,
  RecordingServicePlugin,
} from './recording/recording-service';
export {
  capacitorRideKeepAlivePlugin,
  IOS_KEEP_ALIVE_BACKGROUND_MODES,
  rideKeepAlive,
} from './recording/ride-keep-alive';
export type { RideKeepAlivePlugin } from './recording/ride-keep-alive';
export {
  ACCESSORY_ACTIVATE_DEADLINE_MILLISECONDS,
  capacitorAccessorySetupPlugin,
  createAccessorySheet,
} from './ble/accessory-setup';
export type { AccessorySetupPlugin, AccessorySheet, ForegroundPage } from './ble/accessory-setup';
export { capacitorRideRestorationPlugin, rideRestoration } from './ble/restoration';
export type { RideRestoration, RideRestorationPlugin } from './ble/restoration';
export type { PermissionAction, PermissionNotice } from './permission/notice';
