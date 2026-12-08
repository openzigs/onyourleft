// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every protected resource the iOS app can reach has its usage description,
 * and no usage description is declared for one it cannot** — App Review's
 * rejection of 2026-12-08 (guidelines 2.1(a) and 5.1.1(ii)).
 *
 * iOS ends an app the moment it touches a protected resource — the camera, the
 * microphone, location, Bluetooth, the photo library and the rest — without
 * the matching `NS…UsageDescription` in `Info.plist` (a `TCC` abort). App
 * Review hit exactly that: a file input offered *Take Photo or Video*, filming
 * asked for the microphone, and the app had no microphone string. A key the
 * app does not need is the other half: guideline 5.1.1 asks an app to request
 * only what it uses, and each string is a promise to the rider.
 *
 * {@link usedResources} is a text scan, deliberately wide, as `swift-network.ts`
 * and `privacy-manifest.ts` are: it names an API in code with the comments
 * removed and does not decide whether a use is reachable. It reads two kinds
 * of source:
 *
 * - **native**: Swift and Objective-C — the app's own, each plugin
 *   `CapApp-SPM/Package.swift` names, and `@capacitor/ios`;
 * - **web**: `apps/web/src` and the `src` of each `packages/*` it depends on,
 *   which the WebView runs. WebKit asks iOS on the page's behalf, so
 *   `getUserMedia` with video needs the camera string just as
 *   `AVCaptureDevice` would.
 *
 * {@link usageDescriptionFaults} then holds `Info.plist` to exactly the keys
 * the scan found.
 *
 * ⚠️ **What it cannot see.** A file input's picker is WebKit's, not this
 * client's code: whether one offers the camera is `apps/web/src/support/
 * file-accept.test.ts`'s check, which refuses any that would. A request made
 * through a binary framework, or a local-network connection opened by
 * `fetch` to a LAN address (the iOS app offers no instance, `offered.ts`), is
 * outside a text scan too. The microphone is found only from constraints in
 * the same file as the `getUserMedia` call: `audio: true` built in another
 * module and passed in is not seen.
 */

import { swiftCode } from './swift-network';

/** Which side of the bridge a source is on. */
export type SourceKind = 'native' | 'web';

/** One protected resource: its Info.plist keys and the code that reaches it. */
export interface ProtectedResource {
  /** The keys iOS requires once the resource is used. */
  readonly keys: readonly string[];
  /** Swift or Objective-C that reaches it. */
  readonly native: RegExp;
  /** Client code, run in the WebView, that makes WebKit reach it. */
  readonly web?: RegExp;
}

/**
 * The resources iOS guards with a usage description, as Apple's
 * *Protected resources* list names them, each with the APIs that reach it.
 *
 * Any `getUserMedia` call counts as the camera (wide: the client's only call
 * asks for video), and it reaches the microphone when its constraints ask for
 * audio: an `audio:` not followed by `false`, in a file that calls it.
 */
export const PROTECTED_RESOURCES: Readonly<Record<string, ProtectedResource>> = {
  bluetooth: {
    keys: ['NSBluetoothAlwaysUsageDescription'],
    // No web pattern: WebKit has no Web Bluetooth, so the client reaches
    // Bluetooth on iOS only through the native plugin (`web-bluetooth.md`).
    native: /\bCB(?:Central|Peripheral)Manager\s*\(/,
  },
  camera: {
    keys: ['NSCameraUsageDescription'],
    native: /\bAVCaptureDevice\b|\bUIImagePickerController\b|\bAVCaptureSession\b/,
    web: /\bgetUserMedia\s*\(/,
  },
  microphone: {
    keys: ['NSMicrophoneUsageDescription'],
    native:
      /\brequestRecordPermission\b|\bAVAudioRecorder\b|\bAVAudioApplication\b|\.record\b\s*[,)]/,
    web: /\baudio\s*:(?!\s*false\b)|\bgetDisplayMedia\b|\bMediaRecorder\b/,
  },
  location: {
    keys: ['NSLocationWhenInUseUsageDescription'],
    native: /\bCLLocationManager\s*\(|\bCLBackgroundActivitySession\b/,
    web: /\bnavigator\.geolocation\b|\bgetCurrentPosition\b|\bwatchPosition\b/,
  },
  photoLibrary: {
    keys: ['NSPhotoLibraryUsageDescription'],
    native: /\bPHPhotoLibrary\b|\bPHAsset\.fetch/,
  },
  photoLibraryAdd: {
    keys: ['NSPhotoLibraryAddUsageDescription'],
    native: /\bUIImageWriteToSavedPhotosAlbum\b|\bPHAssetCreationRequest\b/,
  },
  localNetwork: {
    keys: ['NSLocalNetworkUsageDescription'],
    native: /\bNWBrowser\b|\bNetServiceBrowser\b|\bNWListener\b/,
  },
  motion: {
    keys: ['NSMotionUsageDescription'],
    native: /\bCMMotionActivityManager\b|\bCMPedometer\b|\bCMAltimeter\b/,
  },
  health: {
    keys: ['NSHealthShareUsageDescription', 'NSHealthUpdateUsageDescription'],
    native: /\bHKHealthStore\b/,
  },
  contacts: {
    keys: ['NSContactsUsageDescription'],
    native: /\bCNContactStore\b/,
  },
  calendars: {
    keys: ['NSCalendarsFullAccessUsageDescription'],
    native: /\bEKEventStore\b/,
  },
  speech: {
    keys: ['NSSpeechRecognitionUsageDescription'],
    native: /\bSFSpeechRecognizer\b/,
    web: /\b(?:webkit)?SpeechRecognition\b/,
  },
  tracking: {
    keys: ['NSUserTrackingUsageDescription'],
    native: /\bATTrackingManager\b/,
  },
};

/** Every usage-description key {@link PROTECTED_RESOURCES} knows. */
export const KNOWN_USAGE_KEYS: readonly string[] = Object.values(PROTECTED_RESOURCES).flatMap(
  (resource) => resource.keys,
);

/** One use the scan found. */
export interface ResourceUse {
  readonly resource: string;
  readonly line: number;
}

/**
 * Each protected resource `source` reaches, by line, with comments removed.
 * A web file reaches the camera or the microphone only if it calls
 * `getUserMedia` (or records), so the `audio:` and `video:` reads are confined
 * to such a file.
 */
export function usedResources(source: string, kind: SourceKind): ResourceUse[] {
  const code = swiftCode(source);
  const capturesMedia = kind === 'web' && /\bgetUserMedia\s*\(|\bgetDisplayMedia\b/.test(code);
  const uses: ResourceUse[] = [];
  code.split('\n').forEach((text, index) => {
    for (const [resource, { native, web }] of Object.entries(PROTECTED_RESOURCES)) {
      const pattern = kind === 'native' ? native : web;
      if (pattern === undefined) continue;
      if (kind === 'web' && resource === 'microphone' && !capturesMedia) continue;
      if (pattern.test(text)) uses.push({ resource, line: index + 1 });
    }
  });
  return uses;
}

/**
 * Every way `info` (the source Info.plist, parsed) differs from what `used`
 * needs: a used resource with a key missing or empty, and a known key declared
 * for a resource nothing uses.
 */
export function usageDescriptionFaults(
  info: Readonly<Record<string, unknown>>,
  used: ReadonlySet<string>,
): string[] {
  const faults: string[] = [];
  for (const [resource, { keys }] of Object.entries(PROTECTED_RESOURCES)) {
    for (const key of keys) {
      const value = info[key];
      const declared = typeof value === 'string' && value.trim() !== '';
      if (used.has(resource) && !declared) {
        faults.push(
          `${resource} is used and ${key} is ${value === undefined ? 'missing' : 'empty'}`,
        );
      }
      if (!used.has(resource) && value !== undefined) {
        faults.push(`${key} is declared and nothing in the app uses ${resource}`);
      }
    }
  }
  return faults;
}
