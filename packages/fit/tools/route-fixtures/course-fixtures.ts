// SPDX-License-Identifier: Apache-2.0

/**
 * The route course fixtures — #2740 — written into `src/route/fixtures/`.
 *
 *     pnpm --filter @onyourleft/fit run route-fixtures:generate
 *
 * Six files, every one synthetic and every position inside ADR 0004 decision
 * G's `NULL-ISLAND` box: a valid TCX course and a valid FIT course describing
 * the **same** line and the same course points, so a test can hold the two
 * decoders to one answer; and four hostile ones — a TCX with an external
 * entity, a TCX with a billion-laughs entity nest, a FIT course cut off inside
 * a record, and a FIT course whose header promises more data than it has.
 *
 * ## The FIT files are built by the corpus's builder, not by the encoder
 *
 * `tools/fixture-corpus/fit-file-builder.ts` and its own profile table
 * (`fit-profile.ts`) are the corpus's independent derivation of the format,
 * which is what lets a decoder be tested against them rather than against its
 * own assumptions (`fixtures/README.md` §5). The course message numbers were
 * added to both tables, and `decode-corpus.test.ts` holds them equal.
 *
 * ## Nothing here consults a clock or a random source
 *
 * Every value is a closed-form function of a point's index, so
 * `course-fixtures.test.ts` can require the committed bytes to equal a fresh
 * generation.
 */

import { join } from 'node:path';

import type { GeographicPosition } from '@onyourleft/domain';
import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metresToFitAltitude,
  unixSeconds,
  unixSecondsToFitTimestamp,
} from '@onyourleft/domain';

import { ByteWriter } from '../fixture-corpus/byte-writer';
import { fitCrc16 } from '../fixture-corpus/fit-crc';
import type { FieldValue } from '../fixture-corpus/fit-file-builder';
import { FIT_HEADER_SIZE, FitFileBuilder, positionValue } from '../fixture-corpus/fit-file-builder';
import {
  BASE_TYPE,
  DEVELOPMENT_MANUFACTURER_ID,
  ENUM_VALUE,
  FIELD,
  GLOBAL_MESSAGE,
} from '../fixture-corpus/fit-profile';
import { decimal, degrees, document, isoInstant, xmlText } from '../fixture-corpus/xml-builder';

/** Where the committed files live. Inside `src/` because #2740 names it. */
export const ROUTE_FIXTURES_DIRECTORY = join(
  import.meta.dirname,
  '..',
  '..',
  'src',
  'route',
  'fixtures',
);

/** One generated file. */
export interface RouteFixture {
  readonly name: string;
  readonly bytes: Uint8Array;
  /** Why it exists, in one line. */
  readonly purpose: string;
}

/** The course's name, written into both valid files. */
export const COURSE_NAME = 'Synthetic course';

/** How many track points the course carries. */
export const COURSE_POINT_COUNT = 41;

/** The instant the course's points are stamped from. A planner stamps a course with one. */
const COURSE_START_UNIX_SECONDS = 1_718_442_000;

/**
 * Point `index` of the course: a gentle arc east, about 44 m a step, off the
 * exact origin so neither coordinate is zero (`route-fixtures.ts`'s reason).
 */
export function coursePosition(index: number): GeographicPosition {
  return geographicPosition(
    degreesLatitude(0.12 + 0.002 * Math.sin((Math.PI * index) / (COURSE_POINT_COUNT - 1))),
    degreesLongitude(0.15 + 0.0004 * index),
  );
}

/**
 * The height of point `index`, in whole metres: one climb and one descent.
 *
 * Whole metres so the FIT file's 0.2 m altitude step and the TCX file's
 * decimal hold the same number exactly.
 */
export function courseElevation(index: number): number {
  return 20 + Math.round(15 * Math.sin((Math.PI * index) / (COURSE_POINT_COUNT - 1)));
}

/** The course points both valid files carry, in order. */
export const COURSE_POINTS = [
  { index: 0, name: 'Start', tcxType: 'Generic', fitType: 0 },
  { index: 12, name: 'Turn left', tcxType: 'Left', fitType: 6 },
  { index: 20, name: 'Top', tcxType: 'Summit', fitType: 1 },
  { index: 31, name: 'Water', tcxType: 'Water', fitType: 3 },
] as const;

function instant(index: number): number {
  return COURSE_START_UNIX_SECONDS + index * 10;
}

/** The TCX course: one `<Course>` with a `<Lap>`, a `<Track>` and four `<CoursePoint>`s. */
export function validCourseTcx(): string {
  const first = coursePosition(0);
  const last = coursePosition(COURSE_POINT_COUNT - 1);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">',
    '  <Courses>',
    '    <Course>',
    `      <Name>${xmlText(COURSE_NAME)}</Name>`,
    '      <Lap>',
    '        <TotalTimeSeconds>400.0</TotalTimeSeconds>',
    '        <DistanceMeters>1800.0</DistanceMeters>',
    '        <BeginPosition>',
    `          <LatitudeDegrees>${degrees(first.latitude)}</LatitudeDegrees>`,
    `          <LongitudeDegrees>${degrees(first.longitude)}</LongitudeDegrees>`,
    '        </BeginPosition>',
    '        <EndPosition>',
    `          <LatitudeDegrees>${degrees(last.latitude)}</LatitudeDegrees>`,
    `          <LongitudeDegrees>${degrees(last.longitude)}</LongitudeDegrees>`,
    '        </EndPosition>',
    '        <Intensity>Active</Intensity>',
    '      </Lap>',
    '      <Track>',
  ];
  for (let index = 0; index < COURSE_POINT_COUNT; index += 1) {
    const position = coursePosition(index);
    lines.push(
      '        <Trackpoint>',
      `          <Time>${isoInstant(instant(index))}</Time>`,
      '          <Position>',
      `            <LatitudeDegrees>${degrees(position.latitude)}</LatitudeDegrees>`,
      `            <LongitudeDegrees>${degrees(position.longitude)}</LongitudeDegrees>`,
      '          </Position>',
      `          <AltitudeMeters>${decimal(courseElevation(index), 1)}</AltitudeMeters>`,
      '        </Trackpoint>',
    );
  }
  lines.push('      </Track>');
  for (const point of COURSE_POINTS) {
    const position = coursePosition(point.index);
    lines.push(
      '      <CoursePoint>',
      `        <Name>${xmlText(point.name)}</Name>`,
      `        <Time>${isoInstant(instant(point.index))}</Time>`,
      '        <Position>',
      `          <LatitudeDegrees>${degrees(position.latitude)}</LatitudeDegrees>`,
      `          <LongitudeDegrees>${degrees(position.longitude)}</LongitudeDegrees>`,
      '        </Position>',
      `        <PointType>${point.tcxType}</PointType>`,
      '      </CoursePoint>',
    );
  }
  lines.push('    </Course>', '  </Courses>', '</TrainingCenterDatabase>');
  return document(lines);
}

/**
 * The valid course with an external entity declared and referenced.
 *
 * The payload is in the course's own `<Name>`, where a reader that resolved it
 * would put the contents of the named file into a field a rider sees.
 */
export function xxeCourseTcx(): string {
  return validCourseTcx()
    .replace(
      '<TrainingCenterDatabase ',
      [
        '<!DOCTYPE TrainingCenterDatabase [',
        '  <!ELEMENT Name (#PCDATA)>',
        '  <!ENTITY xxe SYSTEM "file:///etc/passwd">',
        ']>',
        '<TrainingCenterDatabase ',
      ].join('\n'),
    )
    .replace(`<Name>${xmlText(COURSE_NAME)}</Name>`, '<Name>&xxe;</Name>');
}

/**
 * The valid course with a billion-laughs nest: ten entities each ten of the
 * last, so `&lol9;` would expand to 10⁹ copies of "lol" — three gigabytes from
 * a file of a few kilobytes.
 */
export function billionLaughsCourseTcx(): string {
  const entities = ['  <!ENTITY lol0 "lol">'];
  for (let level = 1; level <= 9; level += 1) {
    entities.push(`  <!ENTITY lol${String(level)} "${`&lol${String(level - 1)};`.repeat(10)}">`);
  }
  return validCourseTcx()
    .replace(
      '<TrainingCenterDatabase ',
      ['<!DOCTYPE TrainingCenterDatabase [', ...entities, ']>', '<TrainingCenterDatabase '].join(
        '\n',
      ),
    )
    .replace(`<Name>${xmlText(COURSE_NAME)}</Name>`, '<Name>&lol9;</Name>');
}

const COURSE_NAME_SIZE = 24;
const COURSE_POINT_NAME_SIZE = 16;

/** The local message types the FIT course binds. */
const LOCAL = { fileId: 0, course: 1, record: 2, coursePoint: 3 } as const;

interface BuiltCourse {
  /** The data section, after the header and before the CRC. */
  readonly data: Uint8Array;
  /** Where each record message starts, counted from the start of the data section. */
  readonly recordStarts: readonly number[];
}

/** The FIT course's data section, built by the corpus's own builder. */
function buildFitCourse(): BuiltCourse {
  const builder = new FitFileBuilder()
    .definition(LOCAL.fileId, GLOBAL_MESSAGE.fileId, [
      { number: FIELD.fileId.type, size: 1, baseType: BASE_TYPE.enum },
      { number: FIELD.fileId.manufacturer, size: 2, baseType: BASE_TYPE.uint16 },
      { number: FIELD.fileId.timeCreated, size: 4, baseType: BASE_TYPE.uint32 },
    ])
    .data(LOCAL.fileId, [
      { kind: 'u8', value: ENUM_VALUE.fileTypeCourse },
      { kind: 'u16', value: DEVELOPMENT_MANUFACTURER_ID },
      { kind: 'u32', value: unixSecondsToFitTimestamp(unixSeconds(instant(0))) },
    ])
    .definition(LOCAL.course, GLOBAL_MESSAGE.course, [
      { number: FIELD.course.name, size: COURSE_NAME_SIZE, baseType: BASE_TYPE.string },
    ])
    .data(LOCAL.course, [{ kind: 'string', value: COURSE_NAME, size: COURSE_NAME_SIZE }])
    .definition(LOCAL.record, GLOBAL_MESSAGE.record, [
      { number: FIELD.timestamp, size: 4, baseType: BASE_TYPE.uint32 },
      { number: FIELD.record.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
      { number: FIELD.record.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
      { number: FIELD.record.altitude, size: 2, baseType: BASE_TYPE.uint16 },
    ]);

  for (let index = 0; index < COURSE_POINT_COUNT; index += 1) {
    const values: FieldValue[] = [
      { kind: 'u32', value: unixSecondsToFitTimestamp(unixSeconds(instant(index))) },
      positionValue(coursePosition(index)),
      { kind: 'u16', value: metresToFitAltitude(altitudeMetres(courseElevation(index))) },
    ];
    builder.data(LOCAL.record, values);
  }

  builder.definition(LOCAL.coursePoint, GLOBAL_MESSAGE.coursePoint, [
    { number: FIELD.coursePoint.timestamp, size: 4, baseType: BASE_TYPE.uint32 },
    { number: FIELD.coursePoint.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.coursePoint.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.coursePoint.type, size: 1, baseType: BASE_TYPE.enum },
    { number: FIELD.coursePoint.name, size: COURSE_POINT_NAME_SIZE, baseType: BASE_TYPE.string },
  ]);
  for (const point of COURSE_POINTS) {
    builder.data(LOCAL.coursePoint, [
      { kind: 'u32', value: unixSecondsToFitTimestamp(unixSeconds(instant(point.index))) },
      positionValue(coursePosition(point.index)),
      { kind: 'u8', value: point.fitType },
      { kind: 'string', value: point.name, size: COURSE_POINT_NAME_SIZE },
    ]);
  }

  const built = builder.finish();
  return {
    data: built.bytes.subarray(FIT_HEADER_SIZE, built.bytes.length - 2),
    recordStarts: built.dataMessageStarts
      .filter((start) => start.localMessageType === LOCAL.record)
      .map((start) => start.offset - FIT_HEADER_SIZE),
  };
}

/**
 * A whole FIT file around `data`, with a header that declares `declaredSize`
 * bytes of data and **both CRCs correct for what is written**.
 *
 * Correct CRCs are what make the two damaged files test what they say: a
 * header CRC that did not match would be refused as `bad-header-crc` before
 * the size was ever believed, and the fixture would be testing the checksum.
 */
function fitFile(data: Uint8Array, declaredSize: number): Uint8Array {
  const header = new ByteWriter()
    .u8(FIT_HEADER_SIZE)
    .u8(0x20)
    .u16(1)
    .u32(declaredSize)
    .raw([0x2e, 0x46, 0x49, 0x54]);
  header.u16(fitCrc16(header.toUint8Array()));
  const out = new ByteWriter().raw(header.toUint8Array()).raw(data);
  out.u16(fitCrc16(out.toUint8Array()));
  return out.toUint8Array();
}

/** The valid FIT course. */
export function validCourseFit(): Uint8Array {
  const { data } = buildFitCourse();
  return fitFile(data, data.length);
}

/**
 * The FIT course cut off five bytes into its twentieth record, with a header
 * and checksum that agree with the bytes that remain — so the only thing wrong
 * is the record that runs off the end, and the decoder has to find it there.
 */
export function truncatedRecordCourseFit(): Uint8Array {
  const { data, recordStarts } = buildFitCourse();
  const cut = (recordStarts[19] ?? 0) + 5;
  return fitFile(data.subarray(0, cut), cut);
}

/**
 * The whole FIT course, with a header that claims 4 KiB more data than the
 * file holds. Its header CRC is correct for the lie, so the header is
 * internally consistent and only the size is false.
 */
export const LYING_SIZE_EXCESS_BYTES = 4096;

export function lyingSizeHeaderCourseFit(): Uint8Array {
  const { data } = buildFitCourse();
  return fitFile(data, data.length + LYING_SIZE_EXCESS_BYTES);
}

/** The export round trip's route (#2738): its name, length in points and course points. */
export const SYNTHETIC_COURSE_NAME = 'Synthetic S-bend';
export const SYNTHETIC_COURSE_POINT_COUNT = 90;
export const SYNTHETIC_COURSE_POINTS = [
  { index: 0, name: 'Start', tcxType: 'Generic' },
  { index: 18, name: 'Bear right', tcxType: 'Right' },
  { index: 35, name: 'Col', tcxType: '3rd Category' },
  { index: 52, name: 'Cafe', tcxType: 'Food' },
  { index: 70, name: 'Bear left', tcxType: 'Left' },
  { index: 89, name: 'Finish', tcxType: 'Sprint' },
] as const;

/**
 * Point `index` of the export round trip's route: an S-bend about 3.6 km long,
 * so a re-gridded line cannot pass by landing every sample on one straight
 * line (`course.test.ts`'s reason for its own curve).
 */
export function syntheticCoursePosition(index: number): GeographicPosition {
  return geographicPosition(
    degreesLatitude(
      -0.3 + 0.004 * Math.sin((2 * Math.PI * index) / (SYNTHETIC_COURSE_POINT_COUNT - 1)),
    ),
    degreesLongitude(-0.4 + 0.00036 * index),
  );
}

/** Whole metres: two climbs and two descents. */
export function syntheticCourseElevation(index: number): number {
  return 60 + Math.round(25 * Math.sin((4 * Math.PI * index) / (SYNTHETIC_COURSE_POINT_COUNT - 1)));
}

/**
 * The export round trip's input — #2738 names it `synthetic-course.*`. A TCX
 * course, so its course points arrive through `decodeTcxRoute` as a rider's
 * imported file's would. Both coordinates negative, so a sign error in the
 * FIT semicircles cannot hide behind a positive pair.
 */
export function syntheticCourseTcx(): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">',
    '  <Courses>',
    '    <Course>',
    `      <Name>${xmlText(SYNTHETIC_COURSE_NAME)}</Name>`,
    '      <Track>',
  ];
  for (let index = 0; index < SYNTHETIC_COURSE_POINT_COUNT; index += 1) {
    const position = syntheticCoursePosition(index);
    lines.push(
      '        <Trackpoint>',
      '          <Position>',
      `            <LatitudeDegrees>${degrees(position.latitude)}</LatitudeDegrees>`,
      `            <LongitudeDegrees>${degrees(position.longitude)}</LongitudeDegrees>`,
      '          </Position>',
      `          <AltitudeMeters>${decimal(syntheticCourseElevation(index), 1)}</AltitudeMeters>`,
      '        </Trackpoint>',
    );
  }
  lines.push('      </Track>');
  for (const point of SYNTHETIC_COURSE_POINTS) {
    const position = syntheticCoursePosition(point.index);
    lines.push(
      '      <CoursePoint>',
      `        <Name>${xmlText(point.name)}</Name>`,
      '        <Position>',
      `          <LatitudeDegrees>${degrees(position.latitude)}</LatitudeDegrees>`,
      `          <LongitudeDegrees>${degrees(position.longitude)}</LongitudeDegrees>`,
      '        </Position>',
      `        <PointType>${point.tcxType}</PointType>`,
      '      </CoursePoint>',
    );
  }
  lines.push('    </Course>', '  </Courses>', '</TrainingCenterDatabase>');
  return document(lines);
}

const encoder = new TextEncoder();

/** Every fixture, in a fixed order. */
export function buildRouteFixtures(): readonly RouteFixture[] {
  return [
    {
      name: 'course.tcx',
      bytes: encoder.encode(validCourseTcx()),
      purpose: 'a valid TCX v2 course with four course points',
    },
    {
      name: 'course.fit',
      bytes: validCourseFit(),
      purpose: 'the same course as a FIT course file',
    },
    {
      name: 'xxe-external-entity-course.tcx',
      bytes: encoder.encode(xxeCourseTcx()),
      purpose: 'the TCX course with an external entity in its name',
    },
    {
      name: 'billion-laughs-course.tcx',
      bytes: encoder.encode(billionLaughsCourseTcx()),
      purpose: 'the TCX course with a ten-deep entity nest in its name',
    },
    {
      name: 'truncated-record-course.fit',
      bytes: truncatedRecordCourseFit(),
      purpose: 'the FIT course cut off inside a record, header and CRC consistent',
    },
    {
      name: 'lying-size-header-course.fit',
      bytes: lyingSizeHeaderCourseFit(),
      purpose: 'the FIT course whose header claims 4 KiB more data than it holds',
    },
    {
      name: 'synthetic-course.tcx',
      bytes: encoder.encode(syntheticCourseTcx()),
      purpose: 'the FIT export round trip’s input: an S-bend with six course points (#2738)',
    },
  ];
}
