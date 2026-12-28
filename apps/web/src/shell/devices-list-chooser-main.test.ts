// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { stripComments } from '../units/no-inline-units';

/**
 * `main.tsx` is the one module that reads globals and has no export to call,
 * so its two supplies are pinned the way `privacy/no-network.test.ts` pins its
 * own: by reading the code (comments stripped). The sheet is off since #5031
 * (ADR 0120); these hold the wiring it needs if it comes back. Without the
 * first, the transport would stay on the plugin's list; without the second, the
 * shell would never hear that the sheet is there.
 */
describe('main.tsx supplies the accessory sheet — #3604', () => {
  const main = stripComments(
    readFileSync(fileURLToPath(new URL('../main.tsx', import.meta.url)), 'utf8'),
  );

  it('hands the one sheet to the transport', () => {
    const call = main.slice(main.indexOf('mobile.createCapacitorTransport({'));
    expect(call.slice(0, call.indexOf('});'))).toMatch(/\baccessorySheet,/);
  });

  it('hands the shell the answer the transport was given', () => {
    expect(main).toMatch(
      /const listChooser = accessorySheet === undefined \? false : await accessorySheet\.available\(\);/,
    );
    expect(main).toMatch(/\{\.\.\.\(platform\.listChooser \? \{ listChooser: true \} : \{\}\)\}/);
  });
});
