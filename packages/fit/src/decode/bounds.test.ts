// SPDX-License-Identifier: Apache-2.0

/**
 * The limits a FIT decode is held to: the size of the file, the counts in
 * `activity.ts`, and what a definition with no fields means.
 *
 * Every file here is a few hundred bytes to a few hundred kilobytes, but for
 * the one that is a byte over the largest file read. The count limits are
 * reached by passing small ones to `decodeFitActivityFromBytes`, the function
 * the public `decodeFitActivity` calls with the real ones; one case reaches a
 * real limit through the public entry point, to hold that the real ones are
 * what it passes.
 */

import { describe, expect, it } from 'vitest';

import type { FitActivityLimits } from './activity';
import {
  decodeActivity,
  decodeFitActivityFromBytes,
  FIT_ACTIVITY_LIMITS,
  MAXIMUM_FIT_DEVELOPER_FIELDS,
  MAXIMUM_FIT_FIELD_DESCRIPTIONS,
  MAXIMUM_FIT_MESSAGES,
} from './activity';
import { MAXIMUM_FIT_FILE_BYTES, readFitContainer } from './container';
import { FitDecodeError } from './errors';
import { decodeFitActivity } from './index';
import { FIELD, GLOBAL_MESSAGE } from './profile';
import { FitBytes } from './testing/fit-bytes';
import { decodeFitRoute } from '../route/fit-route';

const UINT8 = 0x02;
const HEART_RATE = { number: FIELD.record.heartRate, size: 1, baseType: UINT8 };

/** What a decoder threw, or `undefined`. */
function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

describe('the largest file read', () => {
  it('refuses a file a byte larger, by its size and before its header is read', () => {
    // All zeroes: any byte of it read as a header would be a different refusal.
    const file = new Uint8Array(MAXIMUM_FIT_FILE_BYTES + 1);
    for (const decode of [decodeFitActivity, decodeFitRoute, readFitContainer]) {
      const error = thrownBy(() => decode(file));
      expect(error).toBeInstanceOf(FitDecodeError);
      expect((error as FitDecodeError).code).toBe('file-too-large');
      expect((error as FitDecodeError).byteOffset).toBe(0);
    }
  });

  it('reads a file of exactly that size as far as its own bytes allow', () => {
    const file = new Uint8Array(MAXIMUM_FIT_FILE_BYTES);
    expect((thrownBy(() => decodeFitActivity(file)) as FitDecodeError).code).toBe(
      'bad-header-size',
    );
  });

  it('is 32 MiB', () => {
    expect(MAXIMUM_FIT_FILE_BYTES).toBe(32 * 1024 * 1024);
  });
});

describe('a definition with no fields', () => {
  it('is one fault at the definition, and every message around it is still read', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [HEART_RATE])
      .data(0, [120])
      .definition(1, GLOBAL_MESSAGE.record, [])
      .data(1, [])
      .data(1, [])
      .data(0, [121])
      .finish();
    const container = readFitContainer(file);
    expect(container.messages.map((message) => message.fields[0]?.numeric)).toEqual([120, 121]);
    expect(container.faults.map((fault) => fault.code)).toEqual(['empty-definition']);
    // The header is 14 bytes, the first definition 9 and its data message 2.
    expect(container.faults[0]?.byteOffset).toBe(14 + 9 + 2);
  });

  it('is the same fault when every field it declares has a size of 0', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [
        { number: FIELD.record.heartRate, size: 0, baseType: UINT8 },
        { number: FIELD.record.cadence, size: 0, baseType: UINT8 },
      ])
      .data(0, [])
      .finish();
    const container = readFitContainer(file);
    expect(container.messages).toEqual([]);
    expect(container.faults.map((fault) => fault.code)).toEqual(['empty-definition']);
  });

  it('costs a ride none of its records, through the public decode', () => {
    const file = new FitBytes().definition(0, GLOBAL_MESSAGE.record, [HEART_RATE]);
    for (let index = 0; index < 100; index += 1) file.data(0, [100]);
    // A definition for another local type, which no data message then uses.
    file.definition(5, GLOBAL_MESSAGE.hr, []);
    for (let index = 0; index < 3_500; index += 1) file.data(0, [150]);
    const { activity, faults } = decodeFitActivity(file.finish());
    expect(activity.records).toHaveLength(3_600);
    expect(activity.records.at(-1)?.heartRate).toBe(150);
    expect(faults.map((fault) => fault.code)).toEqual(['empty-definition']);
  });

  it('is bound to its local type, so a message there is no longer read as the type it was', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [HEART_RATE])
      .data(0, [120])
      .definition(0, GLOBAL_MESSAGE.record, [])
      .data(0, [])
      .data(0, [])
      .definition(0, GLOBAL_MESSAGE.record, [HEART_RATE])
      .data(0, [121])
      .finish();
    const { activity, faults } = decodeFitActivity(file);
    expect(activity.records.map((record) => record.heartRate)).toEqual([120, 121]);
    expect(faults.map((fault) => fault.code)).toEqual(['empty-definition']);
  });

  it('is said once however many there are, and none of their messages is handed on', () => {
    const file = new FitBytes();
    for (let local = 0; local < 4; local += 1) file.definition(local, GLOBAL_MESSAGE.event, []);
    for (let index = 0; index < 2_000; index += 1) file.data(index % 4, []);
    // A compressed-timestamp header for local type 1, which is one of them.
    file.compressed(1, 7, []);
    const container = readFitContainer(file.finish());
    expect(container.messages).toEqual([]);
    expect(container.faults.map((fault) => fault.code)).toEqual(['empty-definition']);
    const { activity, faults } = decodeFitActivity(file.finish());
    expect(activity.events).toEqual([]);
    expect(faults.map((fault) => fault.code)).toEqual(['empty-definition']);
  });

  it('does not cost a route its line', () => {
    const SINT32 = 0x85;
    const UINT16 = 0x84;
    const semicircles = (degrees: number): number[] => {
      const value = Math.round((degrees / 180) * 2 ** 31);
      return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff];
    };
    const file = new FitBytes().definition(0, GLOBAL_MESSAGE.record, [
      { number: FIELD.record.positionLatitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.positionLongitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.altitude, size: 2, baseType: UINT16 },
    ]);
    // 500 m up, as the field writes it: (500 + 500) * 5.
    const point = (index: number): number[] => [
      ...semicircles(0.5 + index * 0.001),
      ...semicircles(0.5),
      0x88,
      0x13,
    ];
    for (let index = 0; index < 5; index += 1) file.data(0, point(index));
    file.definition(3, GLOBAL_MESSAGE.event, []).data(3, []);
    for (let index = 5; index < 10; index += 1) file.data(0, point(index));
    const route = decodeFitRoute(file.finish());
    // Ten points a thousandth of a degree of latitude apart: about a kilometre.
    expect(route.profile.totalDistance).toBeGreaterThan(990);
    expect(route.profile.totalDistance).toBeLessThan(1_010);
    expect(route.faults.map((fault) => fault.code)).toEqual(['empty-definition']);
  });
});

describe('a field declared with a size of 0', () => {
  it('is left out of the message, and the fields beside it are read where they are', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [
        { number: FIELD.record.cadence, size: 0, baseType: UINT8 },
        HEART_RATE,
        { number: FIELD.record.power, size: 0, baseType: UINT8 },
      ])
      .data(0, [133])
      .finish();
    const container = readFitContainer(file);
    expect(container.faults).toEqual([]);
    expect(container.messages[0]?.fields.map((field) => field.number)).toEqual([
      FIELD.record.heartRate,
    ]);
    expect(container.messages[0]?.fields[0]?.numeric).toBe(133);
  });

  it('is left out of the developer fields too', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [HEART_RATE], {
        developerFields: [
          { number: 0, size: 0, developerDataIndex: 0 },
          { number: 1, size: 1, developerDataIndex: 0 },
          { number: 2, size: 0, developerDataIndex: 0 },
        ],
      })
      .data(0, [133, 7])
      .finish();
    const message = readFitContainer(file).messages[0];
    expect(message?.developerFields.map((field) => field.fieldDefinitionNumber)).toEqual([1]);
    expect([...(message?.developerFields[0]?.bytes ?? [])]).toEqual([7]);
  });

  it('means a message never holds more field values than it has bytes', () => {
    const fields = Array.from({ length: 255 }, (_, number) => ({
      number,
      size: number === 3 ? 1 : 0,
      baseType: UINT8,
    }));
    const file = new FitBytes().definition(0, GLOBAL_MESSAGE.record, fields);
    for (let index = 0; index < 50; index += 1) file.data(0, [100]);
    const container = readFitContainer(file.finish());
    expect(container.messages).toHaveLength(50);
    for (const message of container.messages) expect(message.fields).toHaveLength(1);
  });
});

/** `count` records, each with a heart rate and `developerFields` one-byte developer fields. */
function recordsFile(count: number, developerFields = 0): Uint8Array {
  const file = new FitBytes().definition(
    0,
    GLOBAL_MESSAGE.record,
    [HEART_RATE],
    developerFields === 0
      ? {}
      : {
          developerFields: Array.from({ length: developerFields }, (_, number) => ({
            number,
            size: 1,
            developerDataIndex: 0,
          })),
        },
  );
  const padding = Array.from({ length: developerFields }, () => 0);
  for (let index = 0; index < count; index += 1) file.data(0, [100 + index, ...padding]);
  return file.finish();
}

function limits(overrides: Partial<FitActivityLimits>): FitActivityLimits {
  return { ...FIT_ACTIVITY_LIMITS, ...overrides };
}

describe('how many messages a decoded activity keeps', () => {
  it('keeps the first ones up to the limit, leaves the rest out, and says so once', () => {
    const { activity, faults } = decodeFitActivityFromBytes(
      recordsFile(12),
      limits({ messages: 5 }),
    );
    expect(activity.records.map((record) => record.heartRate)).toEqual([100, 101, 102, 103, 104]);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-messages']);
    expect(faults[0]?.message).toMatch(/more than 5 messages/);
  });

  it('counts every list together, and still reads the one-off messages past the limit', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [HEART_RATE])
      .definition(1, GLOBAL_MESSAGE.event, [{ number: FIELD.event.event, size: 1, baseType: 0 }])
      .definition(2, GLOBAL_MESSAGE.lap, [{ number: FIELD.messageIndex, size: 1, baseType: UINT8 }])
      .definition(3, GLOBAL_MESSAGE.session, [
        { number: FIELD.messageIndex, size: 1, baseType: UINT8 },
      ])
      .definition(4, GLOBAL_MESSAGE.activity, [
        { number: FIELD.activity.numSessions, size: 1, baseType: UINT8 },
      ])
      .data(1, [0])
      .data(0, [100])
      .data(2, [0])
      .data(0, [101])
      .data(1, [0])
      .data(2, [1])
      .data(3, [0])
      .data(4, [1])
      .finish();
    const { activity, faults } = decodeFitActivityFromBytes(file, limits({ messages: 3 }));
    expect(activity.events).toHaveLength(1);
    expect(activity.records).toHaveLength(1);
    expect(activity.laps).toHaveLength(1);
    expect(activity.sessions).toEqual([]);
    expect(activity.summary?.numSessions).toBe(1);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-messages']);
  });

  it('keeps every message of a file inside the limits, with no fault', () => {
    const { activity, faults } = decodeFitActivity(recordsFile(2_000, 3));
    expect(activity.records).toHaveLength(2_000);
    expect(activity.records.at(-1)?.developerFields).toHaveLength(3);
    expect(faults).toEqual([]);
  });

  it('is the same answer from the array spelling', () => {
    const file = recordsFile(12);
    const small = limits({ messages: 5 });
    const streamed = decodeFitActivityFromBytes(file, small);
    expect(decodeActivity(readFitContainer(file), small)).toEqual(streamed);
  });
});

describe('how many developer field values a decoded activity keeps', () => {
  it('keeps every record past the limit, and leaves out only their developer fields', () => {
    // Four developer fields a record, and room for ten values: two records' worth.
    const { activity, faults } = decodeFitActivityFromBytes(
      recordsFile(6, 4),
      limits({ developerFields: 10 }),
    );
    expect(activity.records.map((record) => record.heartRate)).toEqual([
      100, 101, 102, 103, 104, 105,
    ]);
    expect(activity.records.map((record) => record.developerFields.length)).toEqual([
      4, 4, 0, 0, 0, 0,
    ]);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-developer-fields']);
    expect(faults[0]?.message).toMatch(/more than 10 developer field values/);
  });

  it('keeps the values that reach the limit exactly, with no fault', () => {
    const { activity, faults } = decodeFitActivityFromBytes(
      recordsFile(3, 4),
      limits({ developerFields: 12 }),
    );
    expect(activity.records.map((record) => record.developerFields.length)).toEqual([4, 4, 4]);
    expect(faults).toEqual([]);
  });

  it('leaves out every later message’s, though a smaller one would fit', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [HEART_RATE], {
        developerFields: [
          { number: 0, size: 1, developerDataIndex: 0 },
          { number: 1, size: 1, developerDataIndex: 0 },
        ],
      })
      .definition(1, GLOBAL_MESSAGE.record, [HEART_RATE], {
        developerFields: [{ number: 0, size: 1, developerDataIndex: 0 }],
      })
      .definition(2, GLOBAL_MESSAGE.lap, [HEART_RATE], {
        developerFields: [{ number: 0, size: 1, developerDataIndex: 0 }],
      })
      .data(0, [100, 0, 0])
      .data(0, [101, 0, 0])
      .data(1, [102, 0])
      .data(2, [0, 0])
      .finish();
    const { activity, faults } = decodeFitActivityFromBytes(file, limits({ developerFields: 3 }));
    expect(activity.records.map((record) => record.developerFields.length)).toEqual([2, 0, 0]);
    expect(activity.laps.map((lap) => lap.developerFields.length)).toEqual([0]);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-developer-fields']);
  });

  it('is the same answer from the array spelling', () => {
    const file = recordsFile(6, 4);
    const small = limits({ developerFields: 10 });
    const streamed = decodeFitActivityFromBytes(file, small);
    expect(decodeActivity(readFitContainer(file), small)).toEqual(streamed);
  });
});

/** `count` field descriptions, each naming a developer data index and a field number. */
function descriptionsFile(count: number): Uint8Array {
  const file = new FitBytes().definition(0, GLOBAL_MESSAGE.fieldDescription, [
    { number: FIELD.fieldDescription.developerDataIndex, size: 1, baseType: UINT8 },
    { number: FIELD.fieldDescription.fieldDefinitionNumber, size: 1, baseType: UINT8 },
  ]);
  for (let index = 0; index < count; index += 1) file.data(0, [index % 200, (index >> 8) % 200]);
  return file.finish();
}

describe('how many field descriptions a decoded activity keeps', () => {
  it('keeps the first ones up to the limit and says once that later ones were left out', () => {
    const { activity, faults } = decodeFitActivityFromBytes(
      descriptionsFile(9),
      limits({ fieldDescriptions: 4 }),
    );
    expect(activity.developerFieldDescriptions).toHaveLength(4);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-messages']);
    expect(faults[0]?.message).toMatch(/more than 4 field_description/);
  });

  it('does not name a developer field from a description that was left out', () => {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.fieldDescription, [
        { number: FIELD.fieldDescription.developerDataIndex, size: 1, baseType: UINT8 },
        { number: FIELD.fieldDescription.fieldDefinitionNumber, size: 1, baseType: UINT8 },
        { number: FIELD.fieldDescription.fitBaseTypeId, size: 1, baseType: UINT8 },
      ])
      .data(0, [0, 0, UINT8])
      .data(0, [0, 1, UINT8])
      .definition(1, GLOBAL_MESSAGE.record, [HEART_RATE], {
        developerFields: [
          { number: 0, size: 1, developerDataIndex: 0 },
          { number: 1, size: 1, developerDataIndex: 0 },
        ],
      })
      .data(1, [100, 41, 42])
      .finish();
    const { activity } = decodeFitActivityFromBytes(file, limits({ fieldDescriptions: 1 }));
    expect(activity.records[0]?.developerFields.map((field) => field.numeric)).toEqual([
      41,
      undefined,
    ]);
  });

  it('is held to the real limit by the public decode', () => {
    const { activity, faults } = decodeFitActivity(
      descriptionsFile(MAXIMUM_FIT_FIELD_DESCRIPTIONS + 3),
    );
    expect(activity.developerFieldDescriptions).toHaveLength(MAXIMUM_FIT_FIELD_DESCRIPTIONS);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-messages']);
  });

  it('is the same answer from the array spelling', () => {
    const file = descriptionsFile(9);
    const small = limits({ fieldDescriptions: 4 });
    const streamed = decodeFitActivityFromBytes(file, small);
    expect(decodeActivity(readFitContainer(file), small)).toEqual(streamed);
  });
});

describe('the limits every decode is held to', () => {
  it('are the three constants, and hold the longest ride the app places', () => {
    const TWO_DAYS_AT_ONE_HERTZ = 48 * 60 * 60;
    expect(FIT_ACTIVITY_LIMITS).toEqual({
      messages: MAXIMUM_FIT_MESSAGES,
      developerFields: MAXIMUM_FIT_DEVELOPER_FIELDS,
      fieldDescriptions: MAXIMUM_FIT_FIELD_DESCRIPTIONS,
    });
    expect(MAXIMUM_FIT_MESSAGES).toBe(400_000);
    expect(MAXIMUM_FIT_DEVELOPER_FIELDS).toBe(500_000);
    expect(MAXIMUM_FIT_FIELD_DESCRIPTIONS).toBe(1_024);
    expect(MAXIMUM_FIT_MESSAGES).toBeGreaterThanOrEqual(2 * TWO_DAYS_AT_ONE_HERTZ);
    expect(MAXIMUM_FIT_DEVELOPER_FIELDS).toBeGreaterThanOrEqual(2 * TWO_DAYS_AT_ONE_HERTZ);
  });
});
