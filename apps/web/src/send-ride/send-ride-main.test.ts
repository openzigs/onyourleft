// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { stripComments } from '../units/no-inline-units';

/**
 * `main.tsx` reads globals and has no export to call, so what it hands the
 * shell is pinned by reading its code, as `shell/devices-list-chooser-main.test.ts`
 * does. Without these the button is in no built app, or opens a page over a
 * recording, with every other test green.
 */
describe('main.tsx supplies Send to Strava — #5064', () => {
  const main = stripComments(
    readFileSync(fileURLToPath(new URL('../main.tsx', import.meta.url)), 'utf8'),
  );

  it('hands the shell the port, with the ride controller', () => {
    expect(main).toMatch(/sendRide=\{buildSendRidePort\(rideController\)\}/);
  });

  it('builds it over the one way to save a file, and the ride being recorded', () => {
    const start = main.indexOf('function buildSendRidePort(');
    expect(start).toBeGreaterThan(-1);
    const built = main.slice(start, main.indexOf('\n}\n', start));
    expect(built).toMatch(/save: platformFileSaver\(\)\.save,/);
    // The whole of it (#5103): turned the wrong way round, every other test passed.
    expect(built).toMatch(
      /rideInProgress: \(\) =>\s+rideController !== undefined && rideInProgress\(rideController\.getSnapshot\(\)\.phase\),/,
    );
  });
});
