// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the capture tool hands the browser to run before the app — #5009:
 * `radio-bench.ts`'s made-up devices where `navigator.bluetooth` is, on the
 * page's stepped clock. `radio-script.ts` bundles it; nothing else reads it.
 */

import { createCaptureRadio, TICK_MS, type CaptureRadio } from './radio-bench';

declare global {
  interface Window {
    __oylCaptureRadio?: CaptureRadio;
  }
}

const radio = createCaptureRadio();
window.__oylCaptureRadio = radio;
Object.defineProperty(navigator, 'bluetooth', { value: radio.bluetooth, configurable: true });
window.setInterval(() => {
  radio.tick();
}, TICK_MS);
