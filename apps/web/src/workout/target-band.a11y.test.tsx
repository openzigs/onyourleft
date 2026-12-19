// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The block's target band and the accessibility audit — #1434: on the Ride
 * screen with a running workout, the page audits clean with the band in it,
 * its gauge is an image with a name and no tab stop, the cadence warning is
 * a labelled message, and the sentences that were there before it still are.
 *
 * ⚠️ Contrast is not measured here — jsdom resolves no custom property. Each
 * mark's token is one `tokens.ts` already pairs with the surface it is drawn
 * on (`TargetBand.tsx` §TARGET_BAND_PAINTS, held to `theme.css` by
 * `TargetBand.test.tsx`), and `contrast.a11y.test.ts` walks the pairs.
 */

import { expandWorkout, seconds, thresholdShare } from '@onyourleft/domain';
import { athleteId } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { AA_LARGE_TEXT_OR_NON_TEXT, contrastRatio } from '../design/contrast';
import { paletteColours, THEMES, type ColourToken } from '../design/tokens';
import type { RideWorkoutSnapshot } from '../ride/controller';
import { ridingSnapshot, stubRideController } from '../ride/testing';
import { RideView } from '../views/RideView';
import { mount, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';

import { ERG_CUE, targetBand, targetBandWords } from './target-band';
import { TARGET_BAND_PAINTS } from './TargetBand';

const ATHLETE = athleteId('athlete-a');

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const workout = (cadence: number): RideWorkoutSnapshot => ({
  name: 'Sweet spot',
  status: 'running',
  elapsedSeconds: 300,
  totalSeconds: 1200,
  holdingWatts: 150,
  nowRiding: '10 min at 60%',
  fault: undefined,
  rescue: undefined,
  thresholdWatts: 250,
  hasControl: true,
  targetConfirmed: true,
  live: { power: 140, heartRate: undefined, cadence },
  blockAverageWatts: 147,
  trace: [298, 299, 300].map((at) => ({
    at,
    target: 150,
    power: 140,
    heartRate: undefined,
    range: undefined,
  })),
  timeline: expandWorkout({
    name: 'Sweet spot',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.8) },
    ],
  }),
});

const page = (snapshot: RideWorkoutSnapshot): React.ReactElement => {
  const stub = stubRideController(ridingSnapshot());
  stub.set({ workout: snapshot });
  return (
    <main>
      <h1>Ride</h1>
      <RideView controller={stub.controller} workouts={workoutStub(ATHLETE, [])} />
    </main>
  );
};

describe.each([
  ['spinning freely', 90],
  ['with a low cadence', 58],
] as const)('the target band on the Ride screen, %s — #1434', (_, cadence) => {
  it('is there, and the page audits clean', async () => {
    mounted = await mount(page(workout(cadence)));
    await settle();
    expect(document.querySelector('[data-oyl-target-band]')).not.toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('is an image named by every number it draws, and is not a tab stop', async () => {
    mounted = await mount(page(workout(cadence)));
    await settle();
    const band = targetBand(workout(cadence));
    if (band === undefined) throw new Error('no band');
    const gauge = document.querySelector('[data-oyl-target-band] [role="img"]');
    expect(gauge?.getAttribute('aria-label')).toBe(targetBandWords(band).name);
    expect(gauge?.hasAttribute('tabindex')).toBe(false);
  });

  it('says under the band in words, and who holds what in ERG', async () => {
    mounted = await mount(page(workout(cadence)));
    await settle();
    const text = document.querySelector('[data-oyl-target-band]')?.textContent ?? '';
    expect(text).toContain('Ride 142–158 W');
    expect(text).toContain('2 W under the band');
    // #3658: the time left is the Now card's reading, not the band's line.
    expect(text).not.toContain('left in this block');
    expect(text).toContain(ERG_CUE);
    expect(text.includes('Spin faster now')).toBe(cadence < 65);
  });

  it('keeps the sentences that were there before it', async () => {
    mounted = await mount(page(workout(cadence)));
    await settle();
    const text = document.body.textContent ?? '';
    expect(text).toContain('Now: 10 min at 60%');
    expect(text).toContain('Holding 150 W.');
  });
});

/**
 * #3659: the gauge's name says its scale as well as its band and its power,
 * and every mark that tells in from out holds 3:1 against each surface it
 * touches (SC 1.4.11) — computed from `tokens.ts` in both palettes, because
 * jsdom resolves no custom property.
 */
describe('the gauge’s scale and its marks — #3659', () => {
  it('is named with both ends of the bar, the band and the 3 s power', () => {
    const band = targetBand(workout(90));
    if (band === undefined) throw new Error('no band');
    const name = targetBandWords(band).name;
    expect(name).toContain(`Scale ${String(band.bottom)}–${String(band.top)} W.`);
    expect(name).toContain(`Target band ${String(band.low)}–${String(band.high)} W`);
    expect(name).toContain('3 s power 140 W');
    expect(name).toBe(
      'Target band 142–158 W, around the 150 W the trainer confirmed. Scale 126–174 W. ' +
        '2 W under the band. 3 s power 140 W. Block average 147 W. 5:00 left in this block.',
    );
  });

  /** Each mark that tells in from out, and every surface it is drawn on. */
  const MARKS: readonly {
    readonly className: string;
    readonly on: readonly ColourToken[];
  }[] = [
    // The band's edges stand on the well and bound the band's shading.
    { className: 'oyl-target-band__band', on: ['surface', 'surfaceRaised'] },
    // The power bar and the average ring cross the band.
    { className: 'oyl-target-band__power', on: ['surface', 'surfaceRaised'] },
    { className: 'oyl-target-band__average', on: ['surface', 'surfaceRaised'] },
    // The standing's shape is beside its word, on the well.
    { className: 'oyl-target-band__way', on: ['surface'] },
  ];

  const markToken = (className: string): ColourToken => {
    const paint = TARGET_BAND_PAINTS.find(
      (each) =>
        each.className === className &&
        (className === 'oyl-target-band__power' || each.property === 'border-color'),
    );
    if (paint === undefined) throw new Error(`${className} is not in TARGET_BAND_PAINTS`);
    return paint.token;
  };

  for (const theme of THEMES) {
    const colours = paletteColours(theme);
    for (const { className, on } of MARKS) {
      for (const surface of on) {
        const token = markToken(className);
        const ratio = contrastRatio(colours[token], colours[surface]);
        it(`${theme}: .${className} (${token}) on ${surface} is ${ratio.toFixed(2)}:1, at least 3:1`, () => {
          expect(ratio).toBeGreaterThanOrEqual(AA_LARGE_TEXT_OR_NON_TEXT);
        });
      }
    }
  }
});
