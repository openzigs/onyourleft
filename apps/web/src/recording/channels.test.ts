// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The composition root's two jobs: turning a sensor measurement into a reading,
 * and deciding what counts as movement.
 *
 * Both are small and both are the kind of code a wrong line survives in
 * silently — a cadence written into the speed channel is a plausible number in
 * a plausible place, and an `isMoving` that answers `false` for a pedalling
 * rider's only sensor stops their Moving time while they ride (#4101).
 */

import {
  beatsPerMinute,
  metresPerSecond,
  revolutionsPerMinute,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { deviceId, WEB_BLUETOOTH, type SensorMeasurement } from '@onyourleft/sensors';
import { describe, expect, it } from 'vitest';

import {
  isMovingReading,
  MOVEMENT_CADENCE_THRESHOLD_RPM,
  MOVEMENT_POWER_THRESHOLD_WATTS,
  MOVEMENT_SPEED_THRESHOLD_METRES_PER_SECOND,
  presenceAwareMovement,
  readingFor,
  type RiderPresence,
} from './channels';

const AT = unixSeconds(1_700_000_000);
const DEVICE = { id: deviceId('sensor-1'), transport: WEB_BLUETOOTH } as const;

describe('a measurement becomes a reading on the right channel', () => {
  it('maps each capability to its own channel, carrying the value and the instant', () => {
    const cases: readonly [SensorMeasurement, string, number][] = [
      [
        { capability: 'heart-rate', device: DEVICE, at: AT, heartRate: beatsPerMinute(150) },
        'heartRate',
        150,
      ],
      [{ capability: 'power', device: DEVICE, at: AT, power: watts(240) }, 'power', 240],
      [
        { capability: 'cadence', device: DEVICE, at: AT, cadence: revolutionsPerMinute(90) },
        'cadence',
        90,
      ],
      [{ capability: 'speed', device: DEVICE, at: AT, speed: metresPerSecond(9.5) }, 'speed', 9.5],
    ];

    for (const [measurement, channel, value] of cases) {
      const reading = readingFor(measurement);
      expect(reading.channel).toBe(channel);
      expect(reading.value).toBe(value);
      expect(reading.at).toBe(AT);
    }
  });

  it('carries the transport’s receive instant, not a fresh one', () => {
    const earlier = unixSeconds(1_600_000_000);
    const reading = readingFor({
      capability: 'power',
      device: DEVICE,
      at: earlier,
      power: watts(200),
    });
    expect(reading.at).toBe(earlier);
  });
});

describe('what counts as movement', () => {
  it('treats a speed above the threshold as movement and one below it as not', () => {
    const above = MOVEMENT_SPEED_THRESHOLD_METRES_PER_SECOND + 0.01;
    expect(isMovingReading({ channel: 'speed', value: metresPerSecond(above), at: AT })).toBe(true);
    // A trainer's simulated speed and a wheel magnet both settle to a small
    // non-zero value, so `> 0` would keep a stationary ride recording forever.
    expect(
      isMovingReading({
        channel: 'speed',
        value: metresPerSecond(MOVEMENT_SPEED_THRESHOLD_METRES_PER_SECOND),
        at: AT,
      }),
    ).toBe(false);
    expect(isMovingReading({ channel: 'speed', value: metresPerSecond(0), at: AT })).toBe(false);
  });

  it('treats any cadence at all as movement, because an indoor ride reports no speed', () => {
    expect(
      isMovingReading({
        channel: 'cadence',
        value: revolutionsPerMinute(MOVEMENT_CADENCE_THRESHOLD_RPM),
        at: AT,
      }),
    ).toBe(true);
    expect(isMovingReading({ channel: 'cadence', value: revolutionsPerMinute(0), at: AT })).toBe(
      false,
    );
  });

  it('treats power above nought as movement, as the game rides a power-only rider on — #4101', () => {
    expect(isMovingReading({ channel: 'power', value: watts(200), at: AT })).toBe(true);
    expect(isMovingReading({ channel: 'power', value: watts(1), at: AT })).toBe(true);
    // 0 W is a rider who has stopped pedalling, or a meter on a parked bike.
    expect(
      isMovingReading({ channel: 'power', value: watts(MOVEMENT_POWER_THRESHOLD_WATTS), at: AT }),
    ).toBe(false);
    expect(isMovingReading({ channel: 'power', value: watts(0), at: AT })).toBe(false);
  });

  it('does not treat heart rate as movement — a strap reports a resting rider', () => {
    expect(isMovingReading({ channel: 'heartRate', value: beatsPerMinute(160), at: AT })).toBe(
      false,
    );
  });
});

describe('the camera’s answer, folded into movement — #390', () => {
  const FLYWHEEL = { channel: 'speed', value: metresPerSecond(8), at: AT } as const;
  const CRANKS = { channel: 'cadence', value: revolutionsPerMinute(85), at: AT } as const;
  const POWER = { channel: 'power', value: watts(200), at: AT } as const;

  it('takes movement away while the camera is sure nobody is there', () => {
    const moving = presenceAwareMovement(() => 'absent');
    // The ERG case: the trainer's own speed and a crank sensor on an empty
    // bike are not a rider.
    expect(moving(FLYWHEEL)).toBe(false);
    expect(moving(CRANKS)).toBe(false);
    // And an ERG target held at an empty bike (#4101).
    expect(moving(POWER)).toBe(false);
  });

  it('changes nothing when the camera cannot tell — unknown never pauses', () => {
    const moving = presenceAwareMovement(() => 'unknown');
    expect(moving(FLYWHEEL)).toBe(true);
    expect(moving(CRANKS)).toBe(true);
    expect(moving(POWER)).toBe(true);
  });

  it('never adds movement: a rider in frame makes no stopped reading movement', () => {
    const moving = presenceAwareMovement(() => 'present');
    expect(moving(FLYWHEEL)).toBe(true);
    expect(moving(POWER)).toBe(true);
    expect(moving({ channel: 'speed', value: metresPerSecond(0), at: AT })).toBe(false);
    expect(moving({ channel: 'power', value: watts(0), at: AT })).toBe(false);
  });

  it('reads the answer on every reading, because it changes during a ride', () => {
    let now: RiderPresence = 'present';
    const moving = presenceAwareMovement(() => now);
    expect(moving(FLYWHEEL)).toBe(true);
    now = 'absent';
    expect(moving(FLYWHEEL)).toBe(false);
    now = 'present';
    expect(moving(FLYWHEEL)).toBe(true);
  });
});
