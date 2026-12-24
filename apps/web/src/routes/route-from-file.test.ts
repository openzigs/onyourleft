// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * TCX and FIT routes through the Routes screen's form and the Files screen's
 * "make a route" — #2741's first criterion, against the **real** local store.
 *
 * The fixtures are #2740's, committed under `packages/fit/src/route/fixtures/`
 * and synthetic (NULL-ISLAND). Each is imported the way a rider imports it —
 * a `File` in a `FormData`, or the Files screen's source — saved the way the
 * screen saves it, and read back through a fresh connection. The distance it
 * must match is the package decoder's own reading of the same bytes, which
 * neither the form nor the store is involved in.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { unixSeconds } from '@onyourleft/domain';
import {
  BASE_TYPE,
  decodeFitRoute,
  decodeTcxRoute,
  FitContainerWriter,
  MAXIMUM_POINTS,
  numericValue,
} from '@onyourleft/fit';
import { routeId, type RouteRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';

import { routeFromImportedFile } from '../transfer/route-from-import';
import {
  fileTooLargeDetail,
  MAXIMUM_IMPORT_FILE_BYTES,
  maximumFileBytes,
} from '../transfer/file-format';
import { bytesSource } from '../transfer/testing';

import { LOOP_FIELD, routeFromImportForm } from './import-form';
import {
  notARouteFileText,
  routeFileTooLargeText,
  routeFromFileBytes,
  type SaveOutcome,
} from './save';

const FIXTURES = fileURLToPath(
  new URL('../../../../packages/fit/src/route/fixtures/', import.meta.url),
);

function fixture(name: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(readFileSync(`${FIXTURES}${name}`));
}

const NEW_ROUTE = routeId('route-from-a-course');
const NOW = unixSeconds(1_765_000_000);

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

async function openSeeded(): Promise<StoreHarness> {
  const opened = createStoreHarness();
  await seedAthletes(opened);
  harness = opened;
  return opened;
}

/** The form as a submit hands it over: one chosen file. */
async function throughTheForm(name: string, bytes: Uint8Array<ArrayBuffer>): Promise<SaveOutcome> {
  const form = new FormData();
  form.set('file', new File([bytes], name));
  return routeFromImportForm(form, { id: NEW_ROUTE, owner: ATHLETE_A, now: NOW });
}

async function readBack(open: StoreHarness): Promise<RouteRecord | undefined> {
  return open.read(async (store) => store.getRoute(ATHLETE_A, NEW_ROUTE));
}

/** The package decoder's own distance for a fixture — the reference. */
const REFERENCE: Readonly<Record<string, () => number>> = {
  'course.tcx': () =>
    decodeTcxRoute(new TextDecoder().decode(fixture('course.tcx'))).profile.totalDistance,
  'course.fit': () => decodeFitRoute(fixture('course.fit')).profile.totalDistance,
};

describe('the Routes screen’s form takes TCX and FIT', () => {
  for (const name of ['course.tcx', 'course.fit']) {
    it(`saves ${name} as a route a fresh connection reads with the same distance within 1 m`, async () => {
      const open = await openSeeded();

      const outcome = await throughTheForm(name, fixture(name));
      expect(outcome.status).toBe('saved');
      if (outcome.status !== 'saved') return;
      // What `RoutesView`'s submit handler does with a saved outcome.
      await open.write(async (store) => store.putRoute(outcome.record));

      const stored = await readBack(open);
      const reference = REFERENCE[name]?.() ?? Number.NaN;
      expect(reference).toBeGreaterThan(100);
      expect(Math.abs((stored?.profile.totalDistance ?? 0) - reference)).toBeLessThanOrEqual(1);
      expect(stored?.name).toBe('Synthetic course');
      expect(stored?.visibility).toBe('private');
      expect(stored?.createdBy).toBe(ATHLETE_A);
    });
  }

  it('decides the format from the bytes, not the name: a TCX saved as .xml imports', async () => {
    const outcome = await throughTheForm('course.xml', fixture('course.tcx'));
    expect(outcome.status).toBe('saved');
  });

  it('refuses a file that is none of the three, naming it', async () => {
    const outcome = await throughTheForm('notes.txt', new TextEncoder().encode('a shopping list'));
    expect(outcome.status === 'refused' ? outcome.refusal.message : '').toBe(
      notARouteFileText('notes.txt'),
    );
  });

  it.each(['fit', 'gpx', 'tcx'] as const)(
    'refuses a %s file a byte over the largest it reads, by its size',
    (format) => {
      const most = maximumFileBytes(format);
      const sized = (size: number): Uint8Array => {
        const bytes = new Uint8Array(size).fill(0xff);
        if (format === 'fit') bytes.set([14, 0x20, 0, 0, 0, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54]);
        else
          bytes.set(
            new TextEncoder().encode(format === 'gpx' ? '<gpx>' : '<TrainingCenterDatabase>'),
          );
        return bytes;
      };
      const options = { id: NEW_ROUTE, owner: ATHLETE_A, fileName: `long.${format}`, now: NOW };
      const over = routeFromFileBytes(sized(most + 1), options);
      expect(over.status === 'refused' ? over.refusal : undefined).toEqual({
        code: 'unreadable-file',
        message: `long.${format} is too large for this app to read as a route.`,
        detail: fileTooLargeDetail(most + 1, format),
      });
      // At the size it is decoded, and refused for what is in it.
      const at = routeFromFileBytes(sized(most), options);
      expect(at.status === 'refused' ? at.refusal.message : '').toBe(
        `long.${format} isn’t a route this app can read.`,
      );
    },
  );

  it('refuses a file larger than any it reads before reading it off the disk', async () => {
    const file = new File(['<gpx/>'], 'atlas.gpx');
    let read = 0;
    Object.defineProperty(file, 'size', { value: MAXIMUM_IMPORT_FILE_BYTES + 1 });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => {
        read += 1;
        return Promise.resolve(new ArrayBuffer(0));
      },
    });
    const form = new FormData();
    form.set('file', file);
    const outcome = await routeFromImportForm(form, { id: NEW_ROUTE, owner: ATHLETE_A, now: NOW });
    expect(outcome.status === 'refused' ? outcome.refusal : undefined).toEqual({
      code: 'unreadable-file',
      message: 'atlas.gpx is too large for this app to read as a route.',
      detail: fileTooLargeDetail(MAXIMUM_IMPORT_FILE_BYTES + 1, undefined),
    });
    expect(read).toBe(0);
  });

  it('refuses a damaged FIT course, naming FIT and no coordinate', async () => {
    const outcome = await throughTheForm(
      'truncated-record-course.fit',
      fixture('truncated-record-course.fit'),
    );

    expect(outcome.status).toBe('refused');
    const message = outcome.status === 'refused' ? outcome.refusal.message : '';
    // #4017's plain sentence for the rider; the format is named in the detail.
    expect(message).toBe('truncated-record-course.fit isn’t a route this app can read.');
    const detail = outcome.status === 'refused' ? (outcome.refusal.detail ?? '') : '';
    expect(detail).toContain('is not a FIT file this app can read');
    // ADR 0004 decision D: the fixtures sit within one degree of 0, 0, so a
    // coordinate would be spelled "0." or "-0." followed by its decimals.
    expect(message).not.toMatch(/-?0\.\d{3,}/);
    expect(detail).not.toMatch(/-?0\.\d{3,}/);
  });

  it('refuses a TCX with an external entity, naming TCX', async () => {
    const outcome = await throughTheForm(
      'xxe-external-entity-course.tcx',
      fixture('xxe-external-entity-course.tcx'),
    );
    expect(outcome.status === 'refused' ? outcome.refusal.message : '').toBe(
      'xxe-external-entity-course.tcx isn’t a route this app can read.',
    );
    const detail = outcome.status === 'refused' ? (outcome.refusal.detail ?? '') : '';
    expect(detail).toContain('is not a TCX file this app can read');
    // ADR 0004 decision D, as for the FIT case above: no coordinate in the detail.
    expect(detail).not.toMatch(/-?0\.\d{3,}/);
  });

  it('refuses a TCX whose bytes are not UTF-8', () => {
    const text = new TextEncoder().encode('<?xml version="1.0"?><TrainingCenterDatabase>');
    const broken = new Uint8Array([...text, 0xff, 0xfe, 0xfd]);
    const outcome = routeFromFileBytes(broken, {
      id: NEW_ROUTE,
      owner: ATHLETE_A,
      fileName: 'broken.tcx',
      now: NOW,
    });
    // #4126: #4017's plain sentence for the rider, and #2741's technical words
    // — the format and why — behind the Details toggle.
    expect(outcome.status === 'refused' ? outcome.refusal : undefined).toStrictEqual({
      code: 'unreadable-file',
      message: 'broken.tcx isn’t a route this app can read.',
      detail: 'broken.tcx is not a TCX file this app can read: it is not UTF-8 text.',
    });
  });

  it('refuses a route with more points than the codec takes as too large', () => {
    const many = `<gpx><rte>${'<rtept/>'.repeat(MAXIMUM_POINTS + 1)}</rte></gpx>`;
    const outcome = routeFromFileBytes(new TextEncoder().encode(many), {
      id: NEW_ROUTE,
      owner: ATHLETE_A,
      fileName: 'many.gpx',
      now: NOW,
    });
    const refusal = outcome.status === 'refused' ? outcome.refusal : undefined;
    expect(refusal?.code).toBe('unreadable-file');
    expect(refusal?.message).toBe(routeFileTooLargeText('many.gpx'));
    expect(refusal?.detail).toContain(String(MAXIMUM_POINTS));
  });

  const COORDINATES = {
    'on the antimeridian': [
      [0, 180],
      [0, -180],
    ],
    'at a pole': [
      [90, 0],
      [90, 1],
    ],
    'a hair apart': [
      [0.5, 0.5],
      [0.5, 0.500000001],
    ],
  } as const;
  const inGpx = (places: readonly (readonly [number, number])[]): string =>
    `<gpx><rte>${places
      .map(
        ([latitude, longitude]) =>
          `<rtept lat="${String(latitude)}" lon="${String(longitude)}"><ele>1</ele></rtept>`,
      )
      .join('')}</rte></gpx>`;
  const inTcx = (places: readonly (readonly [number, number])[]): string =>
    `<TrainingCenterDatabase><Courses><Course><Track>${places
      .map(
        ([latitude, longitude]) =>
          `<Trackpoint><Position><LatitudeDegrees>${String(latitude)}</LatitudeDegrees>` +
          `<LongitudeDegrees>${String(longitude)}</LongitudeDegrees></Position>` +
          '<AltitudeMeters>1</AltitudeMeters></Trackpoint>',
      )
      .join('')}</Track></Course></Courses></TrainingCenterDatabase>`;
  const inFit = (places: readonly (readonly [number, number])[]): Uint8Array => {
    const semicircles = (degrees: number): number =>
      Math.min(2 ** 31 - 2, Math.round((degrees / 180) * 2 ** 31));
    const writer = new FitContainerWriter();
    for (const [latitude, longitude] of places) {
      writer.message(
        {
          globalMessageNumber: 20,
          fields: [
            { number: 0, size: 4, baseType: BASE_TYPE.sint32 },
            { number: 1, size: 4, baseType: BASE_TYPE.sint32 },
            { number: 2, size: 2, baseType: BASE_TYPE.uint16 },
          ],
        },
        [
          numericValue(semicircles(latitude)),
          numericValue(semicircles(longitude)),
          numericValue(3000),
        ],
      );
    }
    return writer.finish();
  };

  it.each(
    Object.entries(COORDINATES).flatMap(([what, places]) => [
      [what, 'one.gpx', new TextEncoder().encode(inGpx(places))] as const,
      [what, 'one.tcx', new TextEncoder().encode(inTcx(places))] as const,
      [what, 'one.fit', inFit(places)] as const,
    ]),
  )('refuses a route that is one place written as two, %s: %s', (_what, fileName, bytes) => {
    for (const loop of [false, true]) {
      const outcome = routeFromFileBytes(new Uint8Array(bytes), {
        id: NEW_ROUTE,
        owner: ATHLETE_A,
        fileName,
        now: NOW,
        loop,
      });
      expect(outcome.status === 'refused' ? outcome.refusal : undefined).toMatchObject({
        code: 'not-a-route',
        message: `${fileName} has no route in it that this app can follow.`,
        detail: expect.stringContaining('less than a metre long') as string,
      });
    }
  });

  it('applies the loop box to a TCX as to a GPX', async () => {
    const form = new FormData();
    form.set('file', new File([fixture('course.tcx')], 'course.tcx'));
    form.set(LOOP_FIELD, 'on');
    const outcome = await routeFromImportForm(form, { id: NEW_ROUTE, owner: ATHLETE_A, now: NOW });
    // The fixture is an open line, so asking for a loop is refused by name
    // rather than silently ignored.
    expect(outcome.status).toBe('refused');
    expect(outcome.status === 'refused' ? outcome.refusal.code : '').toBe('not-a-loop');
  });
});

describe('the Files screen’s "make a route" takes TCX and FIT', () => {
  for (const name of ['course.tcx', 'course.fit']) {
    it(`saves ${name} as a route a fresh connection can read`, async () => {
      const open = await openSeeded();

      const outcome = await open.write(async (store) =>
        routeFromImportedFile({
          source: bytesSource(name, fixture(name)),
          store,
          owner: ATHLETE_A,
          id: NEW_ROUTE,
          now: NOW,
        }),
      );

      expect(outcome.status).toBe('saved');
      const stored = await readBack(open);
      const reference = REFERENCE[name]?.() ?? Number.NaN;
      expect(Math.abs((stored?.profile.totalDistance ?? 0) - reference)).toBeLessThanOrEqual(1);
    });
  }
});
