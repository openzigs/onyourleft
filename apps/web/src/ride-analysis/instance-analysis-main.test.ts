// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **`late-ports.ts` builds the instance write-up port, and `main.tsx` hands it
 * to the shell** (#1102; built in `late-ports.ts` since #4147).
 * `instance-analysis-wiring.test.tsx` drives the port the way this says it is
 * built; this holds the two files to building and handing it so — in a Node
 * file, because the source scan needs the file system and that one runs in
 * jsdom.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { SOURCE_ROOT } from '../camera/import-walk-testing';
import { stripComments } from '../units/no-inline-units';

const main = stripComments(readFileSync(join(SOURCE_ROOT, 'main.tsx'), 'utf8'));
const late = stripComments(readFileSync(join(SOURCE_ROOT, 'late-ports.ts'), 'utf8'));
const builder = late.slice(
  late.indexOf('function buildInstanceAnalysis('),
  late.indexOf('function buildHostedSettings('),
);

describe('late-ports.ts builds the instance write-up port (#1102)', () => {
  it('finds the builder, so the checks below are not over nothing', () => {
    expect(builder).toContain('createInstanceAnalysis({');
    expect(builder.length).toBeGreaterThan(100);
  });

  it('runs every job over the sealed session the Connect screen keeps (#1192)', () => {
    expect(builder).toMatch(/heldSealedSession\(\{/);
    expect(builder).toMatch(/session: async \(\) => jobSessionOf\(await sealed\(\)\)/);
    expect(builder).toMatch(/connected: \(\) => heldInstanceSession\(storage\) !== undefined/);
  });

  it('builds it over the local store, the local athlete and the camera’s consent, read at the press', () => {
    expect(builder).toMatch(/store: c\.store\(\)/);
    expect(builder).toMatch(/athleteId: LOCAL_ATHLETE/);
    // #1229: the sync base a start reads to name a synced ride.
    expect(builder).toMatch(/syncBase: c\.store\(\)/);
    expect(builder).toMatch(
      /cameraConsented: \(\) => camera\?\.state\(\)\.consent\.local \?\? false/,
    );
  });

  it('watches the recording, so the page lets go of a job during a ride (ADR 0035 D-8)', () => {
    expect(builder).toMatch(
      /inProgress: \(\) => rideInProgress\(rideController\.getSnapshot\(\)\.phase\)/,
    );
  });

  it('passes it to the shell', () => {
    expect(late).toMatch(/instanceAnalysis: buildInstanceAnalysis\(context\),/);
    expect(main).toMatch(/const instanceAnalysis = sealed\?\.ports\.instanceAnalysis;/);
    expect(main).toMatch(
      /\{\.\.\.\(instanceAnalysis === undefined \? \{\} : \{ instanceAnalysis \}\)\}/,
    );
  });
});

describe('late-ports.ts builds the hosted source and the hosted-settings port (#1251)', () => {
  it('offers hosted from the note for the instance signed in to NOW, and sends the list through the job’s own session', () => {
    expect(builder).toMatch(
      /endpoint: \(\) => readHostedOffer\(storage, readInstanceAccount\(storage\)\?\.origin\)/,
    );
    expect(builder).toMatch(
      /sendGuard: \(session\) =>\s+sendMaskingGuard\(session\.channel, session\.token, \(\) =>\s+readMaskingGuard\(c\.store\(\), LOCAL_ATHLETE\),/,
    );
  });

  it('builds the settings port over the sealed session, this device’s storage and its own masking list', () => {
    const settings = late.slice(
      late.indexOf('function buildHostedSettings('),
      late.indexOf('function buildSidePictures('),
    );
    expect(settings).toContain('createHostedSettingsPort({');
    expect(settings).toMatch(/session: heldSealedSession\(\{/);
    expect(settings).toMatch(/guard: \(\) => readMaskingGuard\(c\.store\(\), LOCAL_ATHLETE\)/);
    expect(settings).toMatch(/\bstorage,/);
  });

  it('passes the settings port to the shell', () => {
    expect(late).toMatch(/hostedSettings: buildHostedSettings\(context\),/);
    expect(main).toMatch(/const hostedSettings = sealed\?\.ports\.hostedSettings;/);
    expect(main).toMatch(
      /\{\.\.\.\(hostedSettings === undefined \? \{\} : \{ hostedSettings \}\)\}/,
    );
  });
});
