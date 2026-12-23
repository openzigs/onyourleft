// SPDX-License-Identifier: Apache-2.0

/**
 * The quantities a decoder reads out of a file, each with the question its
 * constructor asks.
 *
 * `make` is `@onyourleft/domain`'s constructor, and it is what decides whether
 * a value is one: it throws a `UnitError` for a value it does not accept, and
 * the decoder turns that into a fault. `admits` is the same question with
 * nothing thrown, for a file whose faults of that kind are already past what
 * the list keeps (`fault-list.ts`): the value is dropped as the others were,
 * and neither error is made to be thrown away.
 *
 * ⚠️ **The two must agree on every number.** `measures.test.ts` holds each
 * `admits` to its `make` over the edges of every range here, and a quantity
 * added to this table is in that test without being named there.
 */

import type { GeographicPosition } from '@onyourleft/domain';
import {
  ABSOLUTE_ZERO_DEGREES_CELSIUS,
  altitudeMetres,
  beatsPerMinute,
  degreesCelsius,
  degreesLatitude,
  degreesLongitude,
  eventTicks,
  FIT_TIMESTAMP_MAX,
  FIT_UINT16_INVALID,
  fitAltitudeToMetres,
  fitTimestampToUnixSeconds,
  geographicPosition,
  isFitSystemTime,
  latitudeSemicircles,
  longitudeSemicircles,
  metres,
  metresPerSecond,
  revolutionsPerMinute,
  seconds,
  SEMICIRCLES_MAX,
  SEMICIRCLES_MIN,
  SEMICIRCLES_PER_QUARTER_TURN,
  semicirclesToPosition,
  UINT16_MODULUS,
  watts,
} from '@onyourleft/domain';

import { SCALE } from './decode/profile';

/** One quantity: its constructor, and whether that constructor takes a value. */
export interface Measure<T> {
  /** @throws {UnitError} for a value that is not this quantity. */
  readonly make: (raw: number) => T;
  /** Whether {@link make} returns for `raw` rather than throwing. */
  readonly admits: (raw: number) => boolean;
}

function notNegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function within(value: number, least: number, most: number): boolean {
  return value >= least && value <= most;
}

function wholeWithin(value: number, least: number, most: number): boolean {
  return Number.isInteger(value) && within(value, least, most);
}

/** A magnitude FIT writes as a whole number of parts, `scale` to the unit. */
function scaled<T>(make: (value: number) => T, scale: number): Measure<T> {
  return { make: (raw) => make(raw / scale), admits: (raw) => notNegative(raw / scale) };
}

/** The quantities read as the file writes them, in GPX, TCX and FIT alike. */
export const MEASURE = {
  altitude: { make: altitudeMetres, admits: Number.isFinite },
  cadence: { make: revolutionsPerMinute, admits: notNegative },
  distance: { make: metres, admits: notNegative },
  duration: { make: seconds, admits: notNegative },
  heartRate: { make: beatsPerMinute, admits: notNegative },
  power: { make: watts, admits: notNegative },
  speed: { make: metresPerSecond, admits: notNegative },
  temperature: {
    make: degreesCelsius,
    admits: (raw: number) => Number.isFinite(raw) && raw >= ABSOLUTE_ZERO_DEGREES_CELSIUS,
  },
} as const;

/** The quantities FIT writes in units of its own. */
export const FIT_MEASURE = {
  altitude: {
    make: fitAltitudeToMetres,
    // The last value of the field is its invalid marker.
    admits: (raw: number) => wholeWithin(raw, 0, FIT_UINT16_INVALID - 1),
  },
  dateTime: {
    make: (raw: number) =>
      isFitSystemTime(raw)
        ? ({ kind: 'systemTime', sinceDeviceStart: seconds(raw) } as const)
        : ({ kind: 'instant', instant: fitTimestampToUnixSeconds(raw) } as const),
    admits: (raw: number) => wholeWithin(raw, 0, FIT_TIMESTAMP_MAX),
  },
  distance: scaled(metres, SCALE.distance),
  duration: scaled(seconds, SCALE.time),
  eventTicks: {
    make: eventTicks,
    admits: (raw: number) => wholeWithin(raw, 0, UINT16_MODULUS - 1),
  },
  speed: scaled(metresPerSecond, SCALE.speed),
} as const;

/** A place, from the two numbers a file writes one as. */
export interface PlaceMeasure {
  /** @throws {UnitError} for a pair that is not a place. */
  readonly make: (latitude: number, longitude: number) => GeographicPosition;
  /** Whether {@link make} returns for the pair rather than throwing. */
  readonly admits: (latitude: number, longitude: number) => boolean;
}

/** A place written in degrees, as GPX and TCX write it. */
export const DEGREES: PlaceMeasure = {
  make: (latitude, longitude) =>
    geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude)),
  admits: (latitude, longitude) => within(latitude, -90, 90) && within(longitude, -180, 180),
};

/**
 * A place written in semicircles, as FIT writes it.
 *
 * The two labelling functions are distinct branded types, so their results
 * cannot be transposed without a compile error. This is the one place in the
 * decoders where an unlabelled sint32 becomes a coordinate, as
 * `packages/domain`'s index.ts requires, and both of FIT's readers call it
 * with the latitude first.
 */
export const SEMICIRCLES: PlaceMeasure = {
  make: (latitude, longitude) =>
    semicirclesToPosition(latitudeSemicircles(latitude), longitudeSemicircles(longitude)),
  admits: (latitude, longitude) =>
    wholeWithin(latitude, -SEMICIRCLES_PER_QUARTER_TURN, SEMICIRCLES_PER_QUARTER_TURN) &&
    wholeWithin(longitude, SEMICIRCLES_MIN, SEMICIRCLES_MAX),
};
