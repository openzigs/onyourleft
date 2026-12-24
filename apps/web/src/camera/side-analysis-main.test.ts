// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `late-ports.ts` — `main.tsx`'s until #4147 moved the pairing there — hands
 * each pairing's `SideAnalysis` the reader that names the hosted service its
 * pictures go on to (#2175), and nothing else fails when it does not: the
 * option is optional, so dropping it only leaves the screen naming no service
 * — a promise to the rider quietly unsaid (#2192).
 *
 * Read from the source, as `retired-hosted-key-main.test.ts` reads `main.tsx`,
 * because the pairing is built only once that chunk is loaded by `main.tsx`,
 * which runs on import. What the reader answers is
 * `instance-pose.test.ts` §`sideInstanceHostedService`'s, and what the screen
 * says with it is `views/SideCameraControl.test.tsx`'s.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { stripComments } from '../units/no-inline-units';

import { SOURCE_ROOT } from './import-walk-testing';

const main = stripComments(readFileSync(join(SOURCE_ROOT, 'late-ports.ts'), 'utf8'));

/** The one `new SideAnalysis({ … })` in `late-ports.ts`, up to its closing `})`. */
function sideAnalysisOptions(): string {
  const start = main.indexOf('new SideAnalysis({');
  expect(start).toBeGreaterThan(0);
  expect(main.indexOf('new SideAnalysis(', start + 1)).toBe(-1);
  const end = main.indexOf('});', start);
  expect(end).toBeGreaterThan(start);
  return main.slice(start, end);
}

describe('late-ports.ts names the hosted service to the side camera’s analysis (#2175, #2192)', () => {
  it('passes hostedService, read from the rider’s choice for the instance signed in to now', () => {
    expect(sideAnalysisOptions().replace(/\s+/g, ' ')).toContain(
      'hostedService: analyser.place === ' +
        "'instance' ? () => sideInstanceHostedService( " +
        'readSideInstanceChoice(sidePictures?.port.sideInstanceOrigin()), ) : undefined,',
    );
  });

  it('passes it from the same choice that sends the pictures to the instance', () => {
    // The pictures go to the instance on `readSideInstanceChoice(origin)`, and
    // the service named must be read off that same choice, not another.
    expect(main.replace(/\s+/g, ' ')).toContain(
      'onInstance: () => readSideInstanceChoice(sidePictures?.port.sideInstanceOrigin()) !== undefined,',
    );
  });
});

describe('late-ports.ts fetches the pose library’s licence texts with the model (#4777)', () => {
  it('asks for them where it makes the worker, and for no other analyser', () => {
    // What keeps them for a rider offline is the loader, and that a rider who
    // used the camera can then read them is `offline.browser.spec.ts`'.
    expect(main.replace(/\s+/g, ' ')).toContain(
      'tablet: () => workerPoseEstimator(() => { ' +
        'loadPoseNoticesDocument().catch(() => undefined); return poseWorker(); }),',
    );
    expect(main.split('loadPoseNoticesDocument()')).toHaveLength(2);
  });
});
