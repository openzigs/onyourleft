// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A refused route import, as the Routes screen says it — #4017.
 *
 * jsdom cannot put a file into a file input (`RoutesView.tsx` §`onImport`), so
 * the form's reader is replaced here by one that hands the screen exactly
 * what the real `routeFromGpx` refuses a broken GPX with. What is under test
 * is the half no other test reaches: that the screen says the plain sentence
 * in error styling, and keeps the parser's words behind a Details toggle.
 */

import { unixSeconds } from '@onyourleft/domain';
import { athleteId as toAthleteId } from '@onyourleft/store';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { routeFromGpx, type SaveOutcome } from '../routes/save';
import { routeStub, stubRouteId } from '../routes/testing';
import { mount, settle, submitForm, type Mounted } from '../testing/mount';

const ATHLETE = toAthleteId('athlete-a');

const next: { outcome: SaveOutcome | undefined } = { outcome: undefined };

vi.mock('../routes/import-form', async (original) => {
  const real = await original<typeof import('../routes/import-form')>();
  return {
    ...real,
    routeFromImportForm: (
      form: FormData,
      options: Parameters<typeof real.routeFromImportForm>[1],
    ) =>
      next.outcome === undefined
        ? real.routeFromImportForm(form, options)
        : Promise.resolve(next.outcome),
  };
});

const { RoutesView } = await import('./RoutesView');

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  next.outcome = undefined;
});

/** What the real importer refuses a GPX that is not XML at all with. */
function brokenGpx(): SaveOutcome {
  return routeFromGpx('not xml at all', {
    id: stubRouteId('route-1'),
    owner: ATHLETE,
    fileName: 'bad.gpx',
    now: unixSeconds(1_700_000_000),
  });
}

async function importRefused(outcome: SaveOutcome | undefined): Promise<HTMLElement> {
  next.outcome = outcome;
  mounted = await mount(<RoutesView port={routeStub(ATHLETE)} now={() => 1_700_000_500} />);
  await settle();
  const form = mounted.container.querySelector('#route-file')?.closest('form');
  await submitForm(form as HTMLFormElement);
  const message = mounted.container.querySelector<HTMLElement>('.oyl-status');
  if (message === null) throw new Error('the refused import said nothing');
  return message;
}

describe('a route file that is not GPX — #4017', () => {
  it('is said in one plain sentence, in error styling, not as a warning', async () => {
    const outcome = brokenGpx();
    expect(outcome.status).toBe('refused');
    const message = await importRefused(outcome);
    expect(message.classList.contains('oyl-status--danger')).toBe(true);
    expect(message.classList.contains('oyl-status--warning')).toBe(false);
    const sentence = message.querySelector('.oyl-status__sentence')?.textContent;
    expect(sentence).toBe('Not imported: bad.gpx isn’t a route this app can read.');
  });

  it('keeps the parser’s own words behind a closed Details toggle', async () => {
    const outcome = brokenGpx();
    if (outcome.status !== 'refused') throw new Error('the broken GPX was saved');
    const message = await importRefused(outcome);
    const details = message.querySelector('details');
    expect(details?.querySelector('summary')?.textContent).toBe('Details');
    expect(details?.open).toBe(false);
    expect(outcome.refusal.detail).toBeDefined();
    expect(details?.textContent).toContain(outcome.refusal.detail);
    expect(message.querySelector('.oyl-status__sentence')?.textContent).not.toContain(
      outcome.refusal.detail,
    );
  });

  it('says a file never chosen as an error too, with no empty toggle', async () => {
    const message = await importRefused(undefined);
    expect(message.classList.contains('oyl-status--danger')).toBe(true);
    expect(message.textContent).toContain('Choose a GPX, TCX or FIT file to import.');
    expect(message.querySelector('details')).toBeNull();
  });
});
