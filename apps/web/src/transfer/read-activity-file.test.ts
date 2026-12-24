// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reading one file, against the codec's own corpus — including the files it is
 * supposed to refuse.
 *
 * The assertions to read first are the two that are not about a happy path:
 * `too-many-samples`, which is the only resource bound this client owns, and
 * the hostile XML pair, which is where `SECURITY.md`'s XXE clause is either
 * honoured or quietly undone by a caller catching too broadly.
 */

import { describe, expect, it } from 'vitest';

import { distanceBetween, metres, seconds, unixSeconds, watts } from '@onyourleft/domain';
import {
  ActivityXmlError,
  decodeFitActivity,
  decodeGpx,
  decodeTcx,
  encodeFitActivity,
  encodeGpx,
  encodeTcx,
  MAXIMUM_FIT_FILE_BYTES,
  MAXIMUM_POINTS,
  MAXIMUM_XML_DOCUMENT_BYTES,
  trackPointsOf,
  type FitRecord,
  type TrackPoint,
} from '@onyourleft/fit';

import { corpusBytes, IMPORTABLE_CORPUS_FILES, REFUSED_CORPUS_FILES } from './corpus';
import { fileTooLargeDetail, MAXIMUM_IMPORT_FILE_BYTES, maximumFileBytes } from './file-format';
import { type FixtureLap, LAPPED_FILE_START, lappedFile, syntheticCourseGpx } from './testing';
import {
  ActivityImportError,
  BROKEN_FIT_LAP_MARK,
  MAXIMUM_IMPORTED_LAPS,
  MAXIMUM_IMPORTED_SAMPLES,
  readActivityFile,
} from './read-activity-file';

/** The error a call threw, typed, or a failure saying it did not throw at all. */
function refusalOf(run: () => unknown): ActivityImportError {
  try {
    run();
  } catch (error: unknown) {
    if (error instanceof ActivityImportError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the file to be refused, and it was read');
}

describe('readActivityFile', () => {
  it.each(IMPORTABLE_CORPUS_FILES)('reads %s into a ride on a 1 Hz grid', (name) => {
    const ride = readActivityFile(name, corpusBytes(name));

    expect(ride.sampleCount).toBeGreaterThan(0);
    expect(ride.sampleInterval).toBe(1);
    expect(ride.startedAt).toBeGreaterThan(0);
    // Every channel present is exactly `sampleCount` long, which is the
    // invariant `putStreamSet` refuses a set for breaking.
    for (const samples of Object.values(ride.channels)) {
      expect(samples).toHaveLength(ride.sampleCount);
    }
    // The name is the file's, because no format in the corpus states one for a
    // FIT file and the rider has to be able to tell three hundred rows apart.
    expect(ride.name.length).toBeGreaterThan(0);
  });

  it('reads a position from a file that has one, and none from one that does not', () => {
    const outdoor = readActivityFile(
      'nominal-outdoor-ride.fit',
      corpusBytes('nominal-outdoor-ride.fit'),
    );
    const indoor = readActivityFile(
      'indoor-trainer-no-position.fit',
      corpusBytes('indoor-trainer-no-position.fit'),
    );

    expect(outdoor.hasPosition).toBe(true);
    expect(outdoor.channels.latitude).toBeDefined();
    expect(outdoor.channels.longitude).toBeDefined();

    // Not a degraded ride: an indoor trainer session is half this product.
    expect(indoor.hasPosition).toBe(false);
    expect(indoor.channels.latitude).toBeUndefined();
    expect(indoor.channels.longitude).toBeUndefined();
    expect(indoor.channels.power).toBeDefined();
  });

  it('keeps a sensor dropout as a gap rather than filling it', () => {
    const ride = readActivityFile('sensor-dropout-30s.fit', corpusBytes('sensor-dropout-30s.fit'));
    const heartRate = ride.channels.heartRate;

    expect(heartRate).toBeDefined();
    const absent = (heartRate ?? []).filter((sample) => sample === undefined).length;
    // ADR 0011: a gap is `undefined`, never zero and never interpolated. A
    // filled gap would score identically on line coverage and corrupt every
    // metric in #11.
    expect(absent).toBeGreaterThanOrEqual(30);
    expect(heartRate).not.toContain(0);
  });

  it('imports a truncated file and reports the truncation rather than dropping the ride', () => {
    const ride = readActivityFile(
      'truncated-mid-record.fit',
      corpusBytes('truncated-mid-record.fit'),
    );

    expect(ride.sampleCount).toBeGreaterThan(0);
    // #30 requires that a truncated file must not discard the whole ride. What
    // this layer owes is that the fault reaches the rider beside the filename
    // instead of being swallowed into "imported".
    expect(ride.faults.length).toBeGreaterThan(0);
  });

  it.each(REFUSED_CORPUS_FILES)('refuses %s with the codec’s own diagnostic', (name) => {
    const refusal = refusalOf(() => readActivityFile(name, corpusBytes(name)));

    expect(refusal.code).toBe('undecodable');
    // Not "import failed": the codec's sentence is the only thing a rider can
    // act on, and flattening it is the specific failure #51's guidance names.
    expect(refusal.message.length).toBeGreaterThan(20);
    expect(refusal.cause).toBeDefined();
  });

  it('salvages a truncated FIT ride and refuses a truncated XML one, which is not a bug', () => {
    const fit = readActivityFile(
      'truncated-mid-record.fit',
      corpusBytes('truncated-mid-record.fit'),
    );
    const xml = refusalOf(() =>
      readActivityFile('truncated-mid-trackpoint.gpx', corpusBytes('truncated-mid-trackpoint.gpx')),
    );

    // The asymmetry is the two formats', not this client's, and it is worth
    // pinning so that neither side drifts silently. A FIT file is a stream of
    // self-delimiting records, so the ones before the cut are complete and #30
    // requires they survive. An XML document that ends with elements still open
    // has no structure to trust at all — the last `<trkpt>` may be missing its
    // `<time>` rather than having none — so it is refused whole.
    expect(fit.sampleCount).toBeGreaterThan(0);
    expect(fit.faults.length).toBeGreaterThan(0);
    expect(xml.code).toBe('undecodable');
    expect(xml.message).toContain('still open');
  });

  it('refuses a file whose only timestamps are device uptime, not instants', () => {
    // `event-timestamp-1024-wrap.fit` carries `hr` messages and a free-running
    // event counter and no `record` with an absolute time. Nothing can place it
    // on a timeline, and dating it from the file's own header would file a ride
    // under a day it was not ridden.
    const refusal = refusalOf(() =>
      readActivityFile(
        'event-timestamp-1024-wrap.fit',
        corpusBytes('event-timestamp-1024-wrap.fit'),
      ),
    );

    expect(refusal.code).toBe('no-timestamped-samples');
  });

  it('refuses an XML file whose bytes are not valid UTF-8', () => {
    // A `.gpx` saved in a legacy code page, which a decade-old archive has. The
    // decoder here is `fatal: true` on purpose: text that cannot be believed is
    // a different failure from a document that is well-formed and wrong, and
    // the lenient decoder would hand the parser replacement characters and
    // report a syntax error at a byte offset that means nothing.
    const latin1 = new Uint8Array([
      ...new TextEncoder().encode('<?xml version="1.0"?><gpx><name>'),
      0xff,
      0xfe,
      ...new TextEncoder().encode('</name></gpx>'),
    ]);

    const refusal = refusalOf(() => readActivityFile('legacy.gpx', latin1));

    expect(refusal.code).toBe('undecodable');
    expect(refusal.message).toContain('UTF-8');
  });

  it('refuses a file that is not an activity file at all, and says which kind it is not', () => {
    const refusal = refusalOf(() =>
      readActivityFile('activities.csv', new TextEncoder().encode('name,date\nride,2024-01-01\n')),
    );

    expect(refusal.code).toBe('unsupported-format');
    expect(refusal.message).toContain('FIT, GPX or TCX');
  });

  it('takes the totals a TCX states, and the name it states, over the derived ones', () => {
    const ride = readActivityFile('nominal-ride.tcx', corpusBytes('nominal-ride.tcx'));

    // TCX carries lap totals and an activity name; FIT's session carries totals
    // and no name. Deriving both from the samples when the file states them is
    // how an imported ride's distance ends up disagreeing with what every other
    // reader shows for the same file.
    expect(ride.distance).toBeGreaterThan(0);
    expect(ride.elapsedTime).toBeGreaterThan(0);
    expect(ride.movingTime).toBeLessThanOrEqual(ride.elapsedTime);
  });

  it('derives a distance from the track when the file states none anywhere', () => {
    // #231. `nominal-ride.gpx` carries 30 positioned trackpoints, no speed, no
    // `<ele>`-adjacent distance and — because GPX has neither — no lap total
    // and no per-point cumulative distance. Before the derivation this imported
    // as 0.0 km with the whole ride sitting in the position channel.
    const ride = readActivityFile('nominal-ride.gpx', corpusBytes('nominal-ride.gpx'));
    const points = trackPointsOf(decodeGpx(text('nominal-ride.gpx')).activity);
    const first = positionOf(points[0]);
    const last = positionOf(points[points.length - 1]);

    // The fixture's track is a straight line, so the sum of its steps and the
    // great-circle distance between its two ends agree to within rounding —
    // which is a check on the total that does not re-run the walk that produced
    // it. A derivation that dropped a step, or double-counted one, misses this.
    expect(ride.distance).toBeCloseTo(distanceBetween(first, last), 3);
    expect(ride.distance).toBeGreaterThan(1000);
  });

  it('keeps a stated distance rather than deriving one over the top of it', () => {
    // The second half of #231: the derivation is a fallback and never an
    // override. The TCX fixture states lap totals AND carries positions, so
    // this is the file where the two answers can disagree — and the stated one
    // has to win, or an imported ride stops matching every other reader of it.
    const ride = readActivityFile('nominal-ride.tcx', corpusBytes('nominal-ride.tcx'));
    const activity = decodeTcx(text('nominal-ride.tcx')).activity;
    const stated = activity.laps.reduce((sum, lap) => sum + (lap.totalDistance ?? 0), 0);

    expect(stated).toBeGreaterThan(0);
    expect(ride.distance).toBe(stated);
    // And the two genuinely disagree, so `toBe(stated)` is not satisfied by
    // both branches at once.
    const first = positionOf(trackPointsOf(activity)[0]);
    const last = positionOf(trackPointsOf(activity)[trackPointsOf(activity).length - 1]);
    expect(distanceBetween(first, last)).not.toBeCloseTo(stated, 0);
  });

  it('keeps the per-point distances a file carries rather than deriving one', () => {
    // A FIT file with no session at all still carries a cumulative distance on
    // every record, and that is the file's own number too. Stripping the
    // session is what makes this the `furthest` branch rather than the stated
    // one — with the session present the first `??` answers and this path is
    // never reached.
    const nominal = decodeFitActivity(corpusBytes('nominal-outdoor-ride.fit')).activity;
    const sessionless = encodeFitActivity({ ...nominal, sessions: [] }).bytes;
    const furthest = nominal.records.reduce(
      (best, record) => Math.max(best, record.distance ?? 0),
      0,
    );

    const ride = readActivityFile('sessionless.fit', sessionless);

    expect(furthest).toBeGreaterThan(0);
    expect(ride.distance).toBe(furthest);
  });

  it('imports a GPX with no position at all and calls no distance a clean import', () => {
    // The shape of `packages/fit/dist/validation-uploads/indoor-no-position.gpx`,
    // built here through the same codec that writes it rather than read from a
    // gitignored build directory: a track whose points carry a time and no
    // coordinates. An indoor trainer ride is half this product, so nought
    // metres is the honest answer and a refusal would be the bug.
    const indoor = encodeGpx(decodeTcx(text('indoor-no-position.tcx')).activity);

    const ride = readActivityFile('indoor-no-position.gpx', new TextEncoder().encode(indoor));

    expect(ride.hasPosition).toBe(false);
    expect(ride.distance).toBe(0);
    expect(ride.sampleCount).toBeGreaterThan(0);
    expect(ride.faults).toHaveLength(0);
  });

  it('never reports a moving time longer than the ride’s own span', () => {
    const honest = decodeFitActivity(corpusBytes('paused-laps.fit')).activity;
    const session = honest.sessions[0];
    if (session === undefined) {
      throw new Error('the paused-laps fixture is expected to carry a session');
    }
    // A file whose session claims a full day of moving time inside a ride an
    // hour long. Not hypothetical: a device whose clock is corrected mid-ride
    // writes a summary that disagrees with its own records, and a stored moving
    // time longer than the elapsed time poisons every metric #11 derives.
    const overstated = encodeFitActivity({
      ...honest,
      sessions: [{ ...session, totalTimerTime: seconds(86_400) }],
    }).bytes;

    expect(readActivityFile('paused-laps.fit', corpusBytes('paused-laps.fit')).movingTime).toBe(
      honest.sessions[0]?.totalTimerTime,
    );
    const clamped = readActivityFile('overstated.fit', overstated);
    expect(clamped.movingTime).toBe(clamped.elapsedTime);
    expect(clamped.movingTime).toBeLessThan(86_400);
  });

  it('bounds both stated totals by the samples’ own span, not by each other', () => {
    const honest = decodeFitActivity(corpusBytes('paused-laps.fit')).activity;
    const session = honest.sessions[0];
    if (session === undefined) {
      throw new Error('the paused-laps fixture is expected to carry a session');
    }
    // ⚠️ The case the clamp above does **not** cover, and the one a corrected
    // clock actually produces: the session overstates *both* totals, so they
    // agree with each other and disagree with every record in the file. A guard
    // that checks one number a file wrote against another number the same file
    // wrote passes this, and the ride lands in #11's analysis as a full day.
    const overstated = encodeFitActivity({
      ...honest,
      sessions: [
        { ...session, totalElapsedTime: seconds(86_400), totalTimerTime: seconds(86_400) },
      ],
    }).bytes;

    const clamped = readActivityFile('overstated-both.fit', overstated);

    // 419 samples one second apart: the span is 418 seconds and nothing the
    // file says about itself can make it longer.
    expect(clamped.sampleCount).toBe(419);
    expect(clamped.elapsedTime).toBe(418);
    expect(clamped.movingTime).toBe(418);
  });

  it('refuses a header-only FIT file, which decodes cleanly and is not a ride', () => {
    const refusal = refusalOf(() =>
      readActivityFile('header-only.fit', corpusBytes('header-only.fit')),
    );

    expect(refusal.code).toBe('no-timestamped-samples');
  });

  it('judges whether a file looks like a course, in all three formats', () => {
    // #232, widened by #2741: `routes/save.ts` makes a route from GPX, TCX and
    // FIT alike, so every format carries a verdict and the Files screen offers
    // "make a route" on each.
    const gpx = readActivityFile('nominal-ride.gpx', corpusBytes('nominal-ride.gpx'));
    const tcx = readActivityFile('nominal-ride.tcx', corpusBytes('nominal-ride.tcx'));
    const fit = readActivityFile(
      'nominal-outdoor-ride.fit',
      corpusBytes('nominal-outdoor-ride.fit'),
    );

    expect(gpx.course).toBeDefined();
    // And it is not flagged: the corpus ride is a synthetic straight line at a
    // constant speed, so `steady-pace` fires — and it carries a heart rate, so
    // the conjunction the rule needs does not. A fixture that *was* flagged
    // would make this assertion pass for the wrong reason.
    expect(gpx.course?.signals).toStrictEqual(['steady-pace']);
    expect(gpx.course?.courseShaped).toBe(false);
    // The same corpus ride in the other two formats: judged, and not flagged
    // for the same reason (it carries a heart rate).
    expect(tcx.course?.courseShaped).toBe(false);
    expect(fit.course?.courseShaped).toBe(false);
    expect(tcx.course?.signals).toContain('steady-pace');
    expect(fit.course?.signals).toContain('steady-pace');
  });

  it('says a refused GPX looked like a course, which is the file a planner exports', () => {
    // The commonest course in the wild: a line, elevation, and no time on any
    // point. It cannot become a ride at all — there is no timeline to place it
    // on — so without the verdict travelling on the refusal the screen's only
    // answer would be "no-timestamped-samples" and the rider would never learn
    // that the other importer takes this file happily.
    const refusal = refusalOf(() =>
      readActivityFile('downloaded-course.gpx', new TextEncoder().encode(syntheticCourseGpx())),
    );

    expect(refusal.code).toBe('no-timestamped-samples');
    expect(refusal.course?.courseShaped).toBe(true);
    expect(refusal.course?.signals).toContain('no-times');
  });

  it('refuses a file whose timestamps span longer than a sample grid is built for', () => {
    // Two records a decade apart: well-formed FIT, and an instruction to
    // allocate 315 million slots per channel. The bound is this client's, not
    // the codec's — the codec has no sample grid — so this is the assertion
    // that says the trust boundary is where it is claimed to be.
    const nominal = decodeFitActivity(corpusBytes('nominal-outdoor-ride.fit')).activity;
    const first = nominal.records[0];
    if (first === undefined) {
      throw new Error('the nominal corpus fixture is expected to carry records');
    }
    const decade: FitRecord = {
      ...first,
      timestamp: {
        kind: 'instant',
        instant: unixSeconds(startOf(first) + 10 * 365 * 86_400),
      },
    };
    const bytes = encodeFitActivity({ ...nominal, records: [first, decade] }).bytes;

    const refusal = refusalOf(() => readActivityFile('decade.fit', bytes));

    expect(refusal.code).toBe('too-many-samples');
    expect(refusal.message).toContain(String(MAXIMUM_IMPORTED_SAMPLES / 3600));
  });
});

describe('a file larger than the largest of its format this client reads', () => {
  /** `size` bytes that begin as a file of the format does, and are nothing after. */
  function sized(format: 'fit' | 'gpx' | 'tcx', size: number): Uint8Array {
    const bytes = new Uint8Array(size).fill(0xff);
    if (format === 'fit') bytes.set([14, 0x20, 0, 0, 0, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54]);
    else
      bytes.set(new TextEncoder().encode(format === 'gpx' ? '<gpx>' : '<TrainingCenterDatabase>'));
    return bytes;
  }

  it.each(['fit', 'gpx', 'tcx'] as const)(
    'refuses a %s file a byte over, by its size, and reads one at the size for what it holds',
    (format) => {
      const most = maximumFileBytes(format);
      const over = refusalOf(() => readActivityFile(`big.${format}`, sized(format, most + 1)));
      expect(over.code).toBe('too-large');
      expect(over.message).toBe(fileTooLargeDetail(most + 1, format));
      expect(over.message).toContain(String(most));
      expect(over.cause).toBeUndefined();
      // At the size it is decoded, and refused for what is in it.
      expect(refusalOf(() => readActivityFile(`big.${format}`, sized(format, most))).code).toBe(
        'undecodable',
      );
    },
  );

  it('refuses a file with more points than the codec takes as too large, not as damaged', () => {
    const many = `<gpx><trk><trkseg>${'<trkpt/>'.repeat(MAXIMUM_POINTS + 1)}</trkseg></trk></gpx>`;
    const bytes = new TextEncoder().encode(many);
    expect(bytes.length).toBeLessThan(maximumFileBytes('gpx'));
    const over = refusalOf(() => readActivityFile('many.gpx', bytes));
    expect(over.code).toBe('too-large');
    expect(over.message).toContain(String(MAXIMUM_POINTS));
    expect(over.cause).toBeInstanceOf(ActivityXmlError);
  });

  it('holds each format to its codec’s own limit', () => {
    expect(maximumFileBytes('fit')).toBe(MAXIMUM_FIT_FILE_BYTES);
    expect(maximumFileBytes('gpx')).toBe(MAXIMUM_XML_DOCUMENT_BYTES);
    expect(maximumFileBytes('tcx')).toBe(MAXIMUM_XML_DOCUMENT_BYTES);
    expect(MAXIMUM_IMPORT_FILE_BYTES).toBe(MAXIMUM_XML_DOCUMENT_BYTES);
  });
});

/** One corpus file as text, for the tests that need the decoder's own view of it. */
function text(name: string): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(corpusBytes(name));
}

/** A track point's position, or a failure naming the fixture's broken expectation. */
function positionOf(point: TrackPoint | undefined) {
  const position = point?.position;
  if (position === undefined) {
    throw new Error('this fixture is expected to carry a position on every trackpoint');
  }
  return position;
}

function startOf(record: FitRecord): number {
  const timestamp = record.timestamp;
  if (timestamp?.kind !== 'instant') {
    throw new Error('the corpus fixture is expected to carry absolute timestamps');
  }
  return timestamp.instant;
}

describe('readActivityFile — totals a file states lap by lap (#1312)', () => {
  it('adds up decimals as the file wrote them, not as floats', () => {
    const start = 1_800_000_000;
    const lap = (from: number, elapsed: number, distance: number) => ({
      startTime: unixSeconds(start + from),
      totalElapsedTime: seconds(elapsed),
      totalDistance: metres(distance),
      points: [0, 1].map((offset) => ({
        timestamp: unixSeconds(start + from + offset * 20),
        position: undefined,
        altitude: undefined,
        distance: undefined,
        speed: undefined,
        heartRate: undefined,
        cadence: undefined,
        power: watts(200),
        temperature: undefined,
      })),
    });
    // 10.1 + 20.2 + 30.3 is 60.599999999999994 in floats, and 0.1 + 0.2 + 0.4
    // is 0.7000000000000001. The file says 60.6 s and 0.7 m.
    const file = encodeTcx({
      startTime: unixSeconds(start),
      name: undefined,
      sport: 'cycling',
      creator: undefined,
      laps: [lap(0, 10.1, 0.1), lap(30, 20.2, 0.2), lap(60, 30.3, 0.4)],
    });

    const ride = readActivityFile('laps.tcx', new TextEncoder().encode(file));

    // Since #1453 the laps' times are the ride's moving time, and its elapsed
    // time is the span of its samples: the first at 0 s, the last at 80 s.
    expect(ride.movingTime).toBe(60.6);
    expect(ride.elapsedTime).toBe(80);
    expect(ride.distance).toBe(0.7);
  });
});

/**
 * #1320: a file's laps as the import lists them. The rows they become, and the
 * rule for which files list any, are `import-batch.test.ts`'s.
 */
describe('readActivityFile — a file’s laps (#1320)', () => {
  /** Garmin's FIT manufacturer number: a file that names its writer. */
  const GARMIN = 1;

  it('lists none past the limit, keeps the ride, and says so; and refuses none at it', () => {
    const lapsOf = (count: number) =>
      readActivityFile(
        'many.fit',
        lappedFile({
          format: 'fit',
          samples: 120,
          writer: GARMIN,
          // Every one of them a lap of no time, which lists nothing either way:
          // the limit is on what the file states, before any lap is bounded.
          laps: Array.from({ length: count }, () => ({ start: 0, elapsed: 0 })),
        }),
      );

    const past = lapsOf(MAXIMUM_IMPORTED_LAPS + 1);
    expect(past.laps).toEqual([]);
    expect(past.sampleCount).toBe(120);
    expect(past.faults).toEqual([
      {
        code: 'laps-past-limit',
        message:
          `the file states ${String(MAXIMUM_IMPORTED_LAPS + 1)} laps, past the ` +
          `${String(MAXIMUM_IMPORTED_LAPS)} this client will list, so the ride was imported ` +
          'without its laps',
      },
    ]);
    expect(lapsOf(MAXIMUM_IMPORTED_LAPS).faults).toEqual([]);
  });

  it('ends a paused TCX lap where the next starts, the last at the last sample, its time its moving time', () => {
    // TCX's TotalTimeSeconds is timer time: these three sum to 150 s while the
    // 300 samples span 299 s, so a bound of first + elapsedTime dropped lap 3,
    // and StartTime + TotalTimeSeconds ended every lap at its first pause.
    const ride = readActivityFile(
      'paused.tcx',
      lappedFile({
        format: 'tcx',
        samples: 300,
        writer: 'a head unit that is not ours',
        laps: [
          { start: 0, elapsed: 60 },
          { start: 150, elapsed: 60 },
          { start: 240, elapsed: 30 },
        ],
      }),
    );
    expect(
      ride.laps.map((lap) => [lap.startedAt - LAPPED_FILE_START, lap.elapsedTime, lap.movingTime]),
    ).toEqual([
      [0, 150, 60],
      [150, 90, 60],
      [240, 59, 30],
    ]);
  });

  /**
   * #1453. The same paused file, read for the RIDE's times: its elapsed time is
   * the span of its samples and its moving time the laps' timer times added up.
   * Before, the sum was taken as the elapsed time, 150 s for a ride whose own
   * laps run 299 s between them.
   */
  it('times a paused TCX ride by the span of its samples, and moves it for the time its laps state', () => {
    const ride = readActivityFile(
      'paused.tcx',
      lappedFile({
        format: 'tcx',
        samples: 300,
        writer: 'a head unit that is not ours',
        laps: [
          { start: 0, elapsed: 60 },
          { start: 150, elapsed: 60 },
          { start: 240, elapsed: 30 },
        ],
      }),
    );
    expect(ride.elapsedTime).toBe(299);
    expect(ride.movingTime).toBe(150);
    expect(ride.laps.reduce((sum, lap) => sum + lap.elapsedTime, 0)).toBeLessThanOrEqual(
      ride.elapsedTime,
    );
  });

  it('holds a TCX ride’s moving time to its elapsed time when its laps state more', () => {
    const ride = readActivityFile(
      'overlong.tcx',
      lappedFile({
        format: 'tcx',
        samples: 120,
        writer: 'a head unit that is not ours',
        laps: [
          { start: 0, elapsed: 100 },
          { start: 60, elapsed: 100 },
        ],
      }),
    );
    expect(ride.elapsedTime).toBe(119);
    expect(ride.movingTime).toBe(119);
  });

  it('runs a lap that states no time of its own to where the next one starts', () => {
    const ride = readActivityFile(
      'untimed.fit',
      lappedFile({
        format: 'fit',
        samples: 120,
        writer: GARMIN,
        laps: [
          { start: 0, elapsed: undefined, distance: 250 },
          { start: 50, elapsed: 69, distance: 345 },
        ],
      }),
    );
    expect(ride.laps.map((lap) => [lap.startedAt - LAPPED_FILE_START, lap.elapsedTime])).toEqual([
      [0, 50],
      [50, 69],
    ]);
  });
});

/**
 * #1320's remaining boxes, on #1321's mark: this client's own TCX lists the
 * laps it marks, and no split either side of them, and since #1320 so does its
 * own FIT, in a developer field of its own (`fit-lap-mark.ts`).
 */
describe('readActivityFile — this client’s own laps (#1320, #1321)', () => {
  /** A FIT `file_id` manufacturer: a file another tool wrote, or re-wrote. */
  const MAKER = 1;

  /** The splits with their marks taken off. */
  function unmarked(laps: readonly FixtureLap[]): readonly FixtureLap[] {
    return laps.map((lap) => ({ ...lap, kind: undefined }));
  }

  /** {@link OWN_LAPS} as this client's FIT, with the third split's mark bytes edited. */
  function withThirdMark(edit: (bytes: Uint8Array) => Uint8Array): Uint8Array {
    const decoded = decodeFitActivity(
      lappedFile({ format: 'fit', samples: 120, writer: undefined, laps: OWN_LAPS }),
    ).activity;
    return encodeFitActivity({
      ...decoded,
      laps: decoded.laps.map((lap, ordinal) =>
        ordinal === 2
          ? {
              ...lap,
              developerFields: lap.developerFields.map((field) => ({
                ...field,
                bytes: edit(field.bytes),
              })),
            }
          : lap,
      ),
    }).bytes;
  }

  /**
   * A lead-in, two whole laps, a part lap and a tail, as this client exports
   * one: each split's distance is its share of the ride's 595 m.
   */
  const OWN_LAPS = [
    { start: 0, elapsed: 20, distance: 100, kind: 'outside' },
    { start: 20, elapsed: 30, distance: 150, kind: 'lap' },
    { start: 50, elapsed: 30, distance: 150, kind: 'lap' },
    { start: 80, elapsed: 25, distance: 125, kind: 'part' },
    { start: 105, elapsed: 14, distance: 70, kind: 'outside' },
  ] as const;

  it('lists the laps of a marked TCX, the part lap marked, and not the splits either side', () => {
    const ride = readActivityFile(
      'own.tcx',
      lappedFile({ format: 'tcx', samples: 120, writer: undefined, laps: OWN_LAPS }),
    );
    expect(
      ride.laps.map((lap) => [
        lap.startedAt - LAPPED_FILE_START,
        lap.elapsedTime,
        lap.distance,
        lap.partial,
      ]),
    ).toEqual([
      [20, 30, 150, false],
      [50, 30, 150, false],
      [80, 25, 125, true],
    ]);
  });

  it('lists the laps of a marked FIT, the part lap marked, and not the splits either side', () => {
    // #1320: the same splits, as this client's FIT export writes them: no
    // maker in the file_id, and its own developer field on every lap.
    const ride = readActivityFile(
      'own.fit',
      lappedFile({ format: 'fit', samples: 120, writer: undefined, laps: OWN_LAPS }),
    );
    expect(ride.faults).toEqual([]);
    expect(
      ride.laps.map((lap) => [
        lap.startedAt - LAPPED_FILE_START,
        lap.elapsedTime,
        lap.distance,
        lap.partial,
      ]),
    ).toEqual([
      [20, 30, 150, false],
      [50, 30, 150, false],
      [80, 25, 125, true],
    ]);
  });

  it('lists no laps from its own FIT written before #1320, which carries no mark', () => {
    // No maker and no mark: a lead-in cannot be told from a lap, so none is listed.
    const ride = readActivityFile(
      'old.fit',
      lappedFile({ format: 'fit', samples: 120, writer: undefined, laps: unmarked(OWN_LAPS) }),
    );
    expect(ride.laps).toEqual([]);
    expect(ride.faults).toEqual([]);
    // The ride itself is still read, every sample of it.
    expect(ride.elapsedTime).toBe(119);
  });

  it('lists the one lap of a marked FIT, which its mark says is a lap', () => {
    const ride = readActivityFile(
      'one.fit',
      lappedFile({
        format: 'fit',
        samples: 120,
        writer: undefined,
        laps: [
          { start: 0, elapsed: 40, distance: 200, kind: 'outside' },
          { start: 40, elapsed: 79, distance: 395, kind: 'lap' },
        ],
      }),
    );
    expect(ride.laps.map((lap) => lap.startedAt - LAPPED_FILE_START)).toEqual([40]);
  });

  it.each([
    ['an unknown mark', (bytes: Uint8Array) => (bytes.length === 1 ? Uint8Array.of(7) : bytes)],
    ['a mark of two bytes', () => Uint8Array.of(1, 1)],
  ])(
    'lists no laps from a FIT that declares the mark and carries %s, and says so',
    (_name, edit) => {
      const ride = readActivityFile('edited.fit', withThirdMark(edit));
      expect(ride.laps).toEqual([]);
      expect(ride.faults).toContainEqual({ code: 'broken-lap-mark', message: BROKEN_FIT_LAP_MARK });
      expect(ride.elapsedTime).toBe(119);
    },
  );

  it('lists no laps from a FIT that declares the mark and leaves a lap without one', () => {
    const decoded = decodeFitActivity(
      lappedFile({ format: 'fit', samples: 120, writer: MAKER, laps: OWN_LAPS }),
    ).activity;
    const bytes = encodeFitActivity({
      ...decoded,
      laps: decoded.laps.map((lap, ordinal) =>
        ordinal === 2 ? { ...lap, developerFields: [] } : lap,
      ),
    }).bytes;
    // Named a maker, too: a broken mark lists none, rather than every split as a lap.
    const ride = readActivityFile('edited.fit', bytes);
    expect(ride.laps).toEqual([]);
    expect(ride.faults).toContainEqual({ code: 'broken-lap-mark', message: BROKEN_FIT_LAP_MARK });
  });

  it('reads the mark, not the maker: a marked FIT another tool re-wrote lists its laps', () => {
    const ride = readActivityFile(
      'rewritten.fit',
      lappedFile({ format: 'fit', samples: 120, writer: MAKER, laps: OWN_LAPS }),
    );
    expect(ride.laps.map((lap) => lap.partial)).toEqual([false, false, true]);
  });

  it('does not take another application’s developer field on a lap for the mark', () => {
    const decoded = decodeFitActivity(
      lappedFile({ format: 'fit', samples: 120, writer: undefined, laps: OWN_LAPS }),
    ).activity;
    // The same field, under another application's id.
    const bytes = encodeFitActivity({
      ...decoded,
      developerApplications: decoded.developerApplications.map((app) => ({
        ...app,
        applicationId: new Uint8Array(16).fill(0xab),
      })),
    }).bytes;
    const ride = readActivityFile('other-app.fit', bytes);
    expect(ride.laps).toEqual([]);
    expect(ride.faults).toEqual([]);
  });

  it('lists the one lap of a marked TCX, which its mark says is a lap', () => {
    const ride = readActivityFile(
      'one.tcx',
      lappedFile({
        format: 'tcx',
        samples: 120,
        writer: undefined,
        laps: [
          { start: 0, elapsed: 40, distance: 200, kind: 'outside' },
          { start: 40, elapsed: 79, distance: 395, kind: 'lap' },
        ],
      }),
    );
    expect(ride.laps.map((lap) => lap.startedAt - LAPPED_FILE_START)).toEqual([40]);
  });

  it.each(['fit', 'tcx'] as const)(
    'lists none from an unmarked %s of its own, as this client wrote before #1321',
    (format) => {
      const ride = readActivityFile(
        `old.${format}`,
        lappedFile({
          format,
          samples: 120,
          writer: undefined,
          laps: OWN_LAPS.map((lap) => ({ ...lap, kind: undefined })),
        }),
      );
      expect(ride.laps).toEqual([]);
    },
  );

  it('reads a TCX Manual lap from elsewhere as a whole lap, not a part lap', () => {
    const ride = readActivityFile(
      'garmin.tcx',
      lappedFile({
        format: 'tcx',
        samples: 120,
        writer: 'Garmin Edge 530',
        // An auto-lap ended at a distance (`Location`) and one the rider
        // pressed (`Manual`): this client's mark has both, but only in a file
        // that names this client.
        laps: [
          { start: 0, elapsed: 60, kind: 'lap' },
          { start: 60, elapsed: 59, kind: 'part' },
        ],
      }),
    );
    expect(ride.laps.map((lap) => lap.partial)).toEqual([false, false]);
  });
});
