// SPDX-License-Identifier: AGPL-3.0-or-later
// THROWAWAY SPIKE CODE for #1760 (spike S2), row 2. Never merged.
//
// A module worker loaded from a bundled URL, as the pose worker is. It reports
// its own origin and runs `onOrigin` exactly as the pose worker's fence does.

import { onOrigin, poseAssetUrl } from '../camera/pose-runtime';
import { POSE_MODEL_FILE } from '../camera/pose-files';

const scope = globalThis as unknown as {
  location: { origin: string; href: string; protocol: string };
  isSecureContext?: boolean;
  postMessage: (value: unknown) => void;
  fetch: typeof fetch;
};

async function report(): Promise<Record<string, unknown>> {
  const origin = scope.location.origin;
  const model = poseAssetUrl(POSE_MODEL_FILE, import.meta.env.BASE_URL, origin);
  const out: Record<string, unknown> = {
    'self.location.origin': origin,
    'self.location.href': scope.location.href,
    'self.location.protocol': scope.location.protocol,
    'self.isSecureContext': scope.isSecureContext,
    poseAssetUrl: model,
    'new URL(poseAssetUrl).origin': new URL(model).origin,
    'onOrigin(poseAssetUrl)': onOrigin(model, origin),
    'onOrigin(https://cdn.jsdelivr.net/x.wasm)': onOrigin('https://cdn.jsdelivr.net/x.wasm', origin),
    'onOrigin(other-scheme://h/x)': onOrigin('other-scheme://h/x', origin),
    'onOrigin(capacitor://elsewhere/x)': onOrigin('capacitor://elsewhere/x', origin),
    'onOrigin(data:,x)': onOrigin('data:,x', origin),
    'new URL(capacitor://localhost/pose/a.wasm).origin': new URL('capacitor://localhost/pose/a.wasm')
      .origin,
  };
  try {
    const response = await scope.fetch(model);
    const bytes = (await response.arrayBuffer()).byteLength;
    out['fetch(poseAssetUrl)'] = `status ${String(response.status)}, ${String(bytes)} bytes`;
  } catch (error) {
    out['fetch(poseAssetUrl)'] = `ERROR ${String(error)}`;
  }
  return out;
}

void report().then(
  (value) => {
    scope.postMessage(value);
  },
  (error: unknown) => {
    scope.postMessage({ error: String(error) });
  },
);
