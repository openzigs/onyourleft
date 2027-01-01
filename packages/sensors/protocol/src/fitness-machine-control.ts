// SPDX-License-Identifier: Apache-2.0

/**
 * The Fitness Machine Control Point (0x2AD9): ERG mode, resistance, and
 * gradient simulation.
 *
 * **This is the file that applies physical resistance to a person who is
 * pedalling.** CLAUDE.md §6 and SECURITY.md both say trainer control is a
 * safety problem and not only a security one, and everything below is arranged
 * around that: the bounds are checked before the write rather than trusted from
 * the device, a setpoint is never reported as applied until the machine has
 * said so, and every state this client claims about the trainer is one the
 * trainer confirmed.
 *
 * ## The control point is a protocol, not a write
 *
 * A fire-and-forget implementation *appears to work* — the developer writing it
 * is usually also pedalling, so the power on the screen is theirs. It fails for
 * a rider in a workout, silently, for the rest of the session. Four things make
 * it a protocol:
 *
 * 1. **`0x2AD9` is indications, not notifications.** CCCD value `0x0002`. A
 *    client that configures `0x0001` gets an ATT error at best and silence at
 *    worst, which reads as a broken trainer rather than a broken client. The
 *    CCCD is configured here before the first write, and again after a
 *    reconnection because the descriptor is per-connection.
 * 2. **Control must be requested and granted.** Until Request Control succeeds
 *    the machine does not error on a setpoint — it *ignores* it (FTMS
 *    §4.16.2). So this client refuses to write one, rather than writing into
 *    the void and reporting success.
 * 3. **Every write is answered by an indication carrying the request op code
 *    and a result code**, and the two must be **correlated**. A client that
 *    writes and assumes success reports an ERG target the trainer rejected; the
 *    rider then pedals against a resistance nobody chose and the screen says
 *    otherwise.
 * 4. **Control is lost, in three different ways**, and each has to be seen:
 *    another client takes it (Fitness Machine Status `0xFF`, at the *top* of
 *    the range), the machine answers `0x05` Control Not Permitted without any
 *    status at all, or **this client's own Reset revokes it** (FTMS
 *    §4.16.2.1). The third is the trap for a workout player that resets between
 *    intervals and keeps sending targets.
 *
 * ## Letting the trainer go: one method, and it sends a Stop — #372
 *
 * ⚠️ **This section has been wrong twice, and a reviewer who remembers either
 * earlier version is reading an old file.** It first said `stop()` was "the
 * deliberate way to end resistance"; then PR #442 said a release was a
 * `0x01` **Reset** because a Reset returns the machine to its defaults. Both
 * were claims about what a machine does, and hardware answered both:
 *
 * | measured 2026-09 on `EB:71:8D:AA:0E:3C` | acknowledged | what the trainer did next |
 * |---|---|---|
 * | `0x08` Stop after a ride on a climb (09-19) | `80 08 01` | kept the grade: cranks heavy, where a ride ended on a descent was easy |
 * | `0x08` Stop after ERG 200 W (09-21) | `80 08 01` | held 195–201 W for 36 s, then power ROSE 99 → 175 W as cadence fell 55 → 46 rpm |
 * | `0x01` Reset after ERG 200 W (09-21, PR #442's build) | `80 01 01` | held 198–202 W across 64–81 rpm for 30 s, then power rose as cadence fell |
 *
 * So on the one trainer this program has been measured against, **neither
 * command releases** — FTMS §4.16.2.1 says a Reset returns a machine to its
 * defaults, and this firmware does not do that for ERG. And a Reset costs
 * something a Stop does not: it revokes control, so every ride would end with
 * the rider pressing *Ask the trainer for control* again for nothing.
 *
 * The owner accepted the retention on 2026-09-21 on the condition that the app
 * can take control again, which it can. So {@link TrainerControl.letGo} sends
 * `0x08` **Stop** — the pre-#442 wire behaviour — and what #442 built around
 * the release is kept: ONE method every release goes through, a release that
 * is not reported as a loss, and no silent Request Control after one.
 *
 * ⚠️ **Nothing here claims a Stop releases the trainer.** It ends the
 * session; on the measured machine the last target stays applied. A rider who
 * is struggling DURING a ride is a different question with a different answer:
 * the one command this trainer demonstrably obeys in ERG is a new target, so a
 * workout eases a rider by writing a LOWER one (`apps/web/src/workout/session.ts`,
 * #441), never by stopping.
 *
 * ## Two failure vocabularies, deliberately not conflated
 *
 * A write can fail as an **ATT error** — the write itself is rejected, no
 * procedure starts (FTMS §4.16.4 says so explicitly), and the transport's
 * promise rejects — or as a **result code** in the indication, which means the
 * procedure ran and refused. `CCCD Improperly Configured` and `Procedure
 * Already In Progress` are the first kind; `Control Not Permitted` and `Invalid
 * Parameter` are the second. They are branched on separately because they mean
 * different things about the machine's state: after an ATT error nothing
 * happened, so the previously confirmed target still stands.
 *
 * ## The bounds are the client's, then the device's
 *
 * A hostile or broken trainer advertises whatever it likes in its Supported
 * Power Range. So the order is: this client's own absolute ceiling
 * ({@link MAX_PLAUSIBLE_TARGET_POWER_WATTS}, checked in
 * `decodeSupportedPowerRange` *and* again here), then the device's advertised
 * range, then quantisation to the device's own increment. A setpoint that fails
 * any of them is refused **without being written** — the failure a rider can
 * feel is the one where a number reaches the brake, not the one where it does
 * not.
 *
 * ## What is deliberately not here
 *
 * - **The vendor control characteristic inside 0x1818.** Some pre-FTMS trainers
 *   expose one; #43's revision block records its op codes and also records that
 *   two independent open-source implementations disagree by a factor of ten on
 *   the rolling-resistance scaling. Writing an unverifiable scaling to a brake
 *   is exactly the thing this file is careful about. GoldenCheetah's precedence
 *   rule is adopted anyway and costs nothing: **prefer a standard controllable
 *   service and fall back only when none was found**, which is what stops level
 *   mode disappearing the day a trainer's firmware gains FTMS.
 * - **Spin Down (`0x13`).** Its success response carries a parameter no other
 *   procedure has, and it needs hardware to be worth anything.
 * - **A clock.** This directory is platform-free, so there is no `setTimeout`.
 *   The procedure timeout is an **injected port**
 *   ({@link TrainerControlOptions.scheduleTimeout}); omit it and a machine that
 *   never answers leaves its procedure pending until `linkLost()` or
 *   `close()`, each of which rejects it rather than leaving the queue wedged
 *   behind an answer that can no longer arrive.
 */

import {
  metresPerSecond,
  resistanceLevel,
  watts,
  type GradePercent,
  type MetresPerSecond,
  type ResistanceLevel,
  type Seconds,
  type Watts,
} from '@onyourleft/domain';

import { SensorError } from '../../src/errors';
import type { Listener, Unsubscribe } from '../../src/subscription';

import {
  MAX_PLAUSIBLE_TARGET_POWER_WATTS,
  type FitnessMachineFeatures,
  type SupportedPowerRange,
  type SupportedResistanceLevelRange,
} from './fitness-machine';
import { createPayloadReader, malformedPayload } from './payload';

// --- The wire format --------------------------------------------------------

/** FTMS 1.0 Table 4.15, plus the Response Code op the indication carries. */
export const FTMS_OP_CODE = {
  requestControl: 0x00,
  reset: 0x01,
  setTargetSpeed: 0x02,
  setTargetInclination: 0x03,
  setTargetResistanceLevel: 0x04,
  setTargetPower: 0x05,
  setTargetHeartRate: 0x06,
  startOrResume: 0x07,
  stopOrPause: 0x08,
  setIndoorBikeSimulationParameters: 0x11,
  setWheelCircumference: 0x12,
  spinDownControl: 0x13,
  setTargetedCadence: 0x14,
  /** ⚠️ The first octet of every response indication. */
  responseCode: 0x80,
} as const;

/** FTMS 1.0 Table 4.24. */
export const FTMS_RESULT_CODE = {
  success: 0x01,
  opCodeNotSupported: 0x02,
  invalidParameter: 0x03,
  operationFailed: 0x04,
  controlNotPermitted: 0x05,
} as const;

/** FTMS 1.0 Table 4.26. `0xFF` is at the top of the range, not the bottom. */
export const FITNESS_MACHINE_STATUS_OP_CODE = {
  reset: 0x01,
  stoppedOrPausedByUser: 0x02,
  stoppedBySafetyKey: 0x03,
  startedOrResumedByUser: 0x04,
  targetResistanceChanged: 0x07,
  targetPowerChanged: 0x08,
  simulationParametersChanged: 0x12,
  /** ⚠️ The only push signal that another client took control. */
  controlPermissionLost: 0xff,
} as const;

/** FTMS 1.0 Table 4.16: the Stop or Pause control information parameter. */
const STOP_OR_PAUSE_PARAMETER = { stop: 0x01, pause: 0x02 } as const;

/** Set Target Power carries a `sint16` of whole watts. */
const SINT16_MIN = -32_768;
const SINT16_MAX = 32_767;

/** Set Target Resistance Level carries a `uint8` at a resolution of 0.1. */
const RESISTANCE_UNITS_PER_LEVEL = 10;

/** Simulation parameter resolutions, FTMS Table 4.20. */
const WIND_SPEED_UNITS_PER_METRE_PER_SECOND = 1000;
const GRADE_UNITS_PER_PERCENT = 100;
const ROLLING_RESISTANCE_UNITS_PER_UNIT = 10_000;
const WIND_RESISTANCE_UNITS_PER_KILOGRAM_PER_METRE = 100;

/**
 * The highest resistance level the Set Target Resistance Level parameter can
 * carry: a `uint8` at a resolution of 0.1.
 *
 * ⚠️ **FTMS 1.0 is internally inconsistent here.** The Supported Resistance
 * Level Range characteristic is a `sint16` at 0.1, so a machine can legally
 * advertise a maximum of 3 276.7 — and machines advertising 32 are common. The
 * *setpoint* cannot express it. Truncating the octet would set 6.4 where 32 was
 * asked for, so this client refuses instead and says why.
 *
 * @unwired it bounds {@link TrainerControl.setTargetResistance}, which nothing
 * in this client calls — see that method. The bound is reached from inside this
 * module and is exported so `fitness-machine-control.test.ts` can assert the
 * refusal against the number rather than against a literal typed twice.
 */
export const MAX_ENCODABLE_RESISTANCE_LEVEL = 255 / RESISTANCE_UNITS_PER_LEVEL;

/**
 * The steepest gradient this client will simulate, in either direction: **25 %**.
 *
 * The parameter is a `sint16` at 0.01 %, so the wire allows ±327.67 %. A grade
 * beyond this is a course-file fault or a hostile input, and it reaches a brake
 * that a rider is pushing against. It was 40 % — "steeper than the steepest
 * paved road", about 35 % — until 2026-12-15, when the course ceiling
 * (`@onyourleft/domain` §`MAX_SIMULATED_GRADE_PERCENT`) fell to 25 % for the
 * reasons given there, and this falls with it so that no caller of this client,
 * walked or not, can ask for more than a course can.
 */
export const MAX_PLAUSIBLE_GRADE_PERCENT = 25;

/** Rolling resistance is a `uint8` at 0.0001. */
const MAX_ROLLING_RESISTANCE_COEFFICIENT = 255 / ROLLING_RESISTANCE_UNITS_PER_UNIT;

/** Wind resistance is a `uint8` at 0.01 kg/m. */
const MAX_WIND_RESISTANCE_COEFFICIENT = 255 / WIND_RESISTANCE_UNITS_PER_KILOGRAM_PER_METRE;

/**
 * The strongest headwind this client will simulate (#4281).
 *
 * Wind speed is a `sint16` at 0.001 m/s, so the field carries ±32.767 m/s —
 * 118 km/h, and until #4281 that field width was the only bound. This is a
 * **plausibility bound**, like every `MAX_PLAUSIBLE_*` in this program: 20 m/s
 * is 72 km/h, the top of Beaufort force 8, a gale, and nobody rides into more.
 * A wind beyond it is a course-file fault or a hostile input, and on the wire
 * it is a brake the rider is pushing against. It is bounded on its magnitude,
 * as the gradient is, so a negative value that got past the `MetresPerSecond`
 * type is bounded too. The encoder keeps the field-width check.
 *
 * The *usable* range is narrower still and in one direction only: `sint16`
 * admits a tailwind, `MetresPerSecond` is non-negative, so a tailwind cannot be
 * expressed through this parameter at all. That is #16's problem to raise when
 * it drives conditions from a course, and it is a domain-type question rather
 * than a wire one.
 */
const MAX_PLAUSIBLE_WIND_SPEED_METRES_PER_SECOND = 20;

/**
 * The simulated course conditions a trainer is asked to reproduce.
 *
 * Only `grade` is required, and it is the one #16 drives from course gradient.
 * The other three default to a road bike on tarmac in still air, because a
 * caller that supplies a grade and nothing else means "this hill, nothing
 * else", and leaving the coefficients at zero would mean "this hill, in a
 * vacuum, on ice".
 */
export interface SimulationParameters {
  /** Signed. Negative is a descent, and the sign reaches the rider's legs. */
  readonly grade: GradePercent;
  /** Headwind, in metres per second. Defaults to still air. */
  readonly windSpeed?: MetresPerSecond | undefined;
  /** Crr, unitless. Defaults to 0.004 — a road tyre on tarmac. */
  readonly rollingResistanceCoefficient?: number | undefined;
  /** Cw, in kg/m. Defaults to 0.51 — a rider on the hoods. */
  readonly windResistanceCoefficient?: number | undefined;
}

const DEFAULT_ROLLING_RESISTANCE_COEFFICIENT = 0.004;
const DEFAULT_WIND_RESISTANCE_COEFFICIENT = 0.51;

/** Every control point procedure this client performs. */
export type ControlRequest =
  | { readonly opCode: 'request-control' }
  | { readonly opCode: 'reset' }
  | { readonly opCode: 'start-or-resume' }
  | { readonly opCode: 'stop' }
  | { readonly opCode: 'pause' }
  | { readonly opCode: 'set-target-power'; readonly target: Watts }
  | { readonly opCode: 'set-target-resistance'; readonly level: ResistanceLevel }
  | { readonly opCode: 'set-simulation-parameters'; readonly parameters: SimulationParameters };

/** The op code octet each request is written with. */
function opCodeOf(request: ControlRequest): number {
  switch (request.opCode) {
    case 'request-control':
      return FTMS_OP_CODE.requestControl;
    case 'reset':
      return FTMS_OP_CODE.reset;
    case 'start-or-resume':
      return FTMS_OP_CODE.startOrResume;
    case 'stop':
    case 'pause':
      return FTMS_OP_CODE.stopOrPause;
    case 'set-target-power':
      return FTMS_OP_CODE.setTargetPower;
    case 'set-target-resistance':
      return FTMS_OP_CODE.setTargetResistanceLevel;
    case 'set-simulation-parameters':
      return FTMS_OP_CODE.setIndoorBikeSimulationParameters;
  }
}

/** Raise the one error this file refuses a setpoint with. */
function outOfRange(message: string): SensorError {
  return new SensorError('control-out-of-range', message);
}

/** Round to the wire's integer units, refusing anything the field cannot carry. */
function scaled(
  value: number,
  unitsPerValue: number,
  min: number,
  max: number,
  what: string,
): number {
  // ⚠️ #4281: NaN fails both comparisons below, so without this a NaN passed
  // the range test and `bytesOf` wrote it as 0 — a Cw of 0 takes the air out
  // of the simulation. Infinity is refused here too, before the rounding.
  if (!Number.isFinite(value)) {
    throw outOfRange(`${what} of ${String(value)} is not a finite number`);
  }
  const raw = Math.round(value * unitsPerValue);
  if (raw < min || raw > max) {
    throw outOfRange(
      `${what} of ${String(value)} does not fit the field the specification gives it`,
    );
  }
  return raw;
}

/** Little-endian, the mirror of `PayloadReader`. */
function bytesOf(...octets: number[]): Uint8Array {
  return Uint8Array.from(octets);
}

function littleEndian16(raw: number): [number, number] {
  const unsigned = raw < 0 ? raw + 0x1_0000 : raw;
  return [unsigned & 0xff, (unsigned >>> 8) & 0xff];
}

/**
 * Encode one control point request.
 *
 * @throws {SensorError} `control-out-of-range` for a parameter the wire field
 * cannot carry. Encoding is where a scaling error becomes a physical one, so
 * the range check is here as well as in the client — a caller that reaches for
 * the encoder directly gets the same refusal.
 */
export function encodeControlRequest(request: ControlRequest): Uint8Array {
  const op = opCodeOf(request);
  switch (request.opCode) {
    case 'request-control':
    case 'reset':
    case 'start-or-resume':
      return bytesOf(op);
    case 'stop':
      return bytesOf(op, STOP_OR_PAUSE_PARAMETER.stop);
    case 'pause':
      return bytesOf(op, STOP_OR_PAUSE_PARAMETER.pause);
    case 'set-target-power':
      return bytesOf(
        op,
        ...littleEndian16(scaled(request.target, 1, SINT16_MIN, SINT16_MAX, 'a target power')),
      );
    case 'set-target-resistance':
      return bytesOf(
        op,
        scaled(request.level, RESISTANCE_UNITS_PER_LEVEL, 0, 255, 'a target resistance level'),
      );
    case 'set-simulation-parameters': {
      const { parameters } = request;
      const wind = scaled(
        parameters.windSpeed ?? 0,
        WIND_SPEED_UNITS_PER_METRE_PER_SECOND,
        SINT16_MIN,
        SINT16_MAX,
        'a wind speed',
      );
      // The one signed field that matters to a rider: a descent must stay a
      // descent. `littleEndian16` writes the twos complement.
      const grade = scaled(
        parameters.grade,
        GRADE_UNITS_PER_PERCENT,
        SINT16_MIN,
        SINT16_MAX,
        'a gradient',
      );
      const crr = scaled(
        parameters.rollingResistanceCoefficient ?? DEFAULT_ROLLING_RESISTANCE_COEFFICIENT,
        ROLLING_RESISTANCE_UNITS_PER_UNIT,
        0,
        255,
        'a rolling resistance coefficient',
      );
      const cw = scaled(
        parameters.windResistanceCoefficient ?? DEFAULT_WIND_RESISTANCE_COEFFICIENT,
        WIND_RESISTANCE_UNITS_PER_KILOGRAM_PER_METRE,
        0,
        255,
        'a wind resistance coefficient',
      );
      return bytesOf(op, ...littleEndian16(wind), ...littleEndian16(grade), crr, cw);
    }
  }
}

/** What the machine said about the procedure it just ran. */
export type ControlResult =
  | 'success'
  | 'op-code-not-supported'
  | 'invalid-parameter'
  | 'operation-failed'
  | 'control-not-permitted'
  /** `0x06`–`0xFF`. Not success, and named so it cannot be mistaken for one. */
  | 'reserved';

/** One response indication, decoded. */
export interface ControlResponse {
  /** The op code the machine says it is answering. **Correlate this.** */
  readonly requestOpCode: number;
  readonly result: ControlResult;
}

/**
 * Who refused a control point procedure, and with what — #3104: the one
 * thing a `control-rejected` error's code does not say. Either the machine
 * answered with a result that is not success, or the attribute protocol
 * refused the write before the machine ran anything.
 */
export type ControlRefusal =
  | { readonly by: 'machine'; readonly result: ControlResult }
  | { readonly by: 'attribute-protocol' };

/** The refusals {@link createTrainerControl} threw, by the error it threw. */
const refusals = new WeakMap<object, ControlRefusal>();

/**
 * What refused the procedure `error` reports — #3104 — or `undefined` where
 * `error` is not a refusal a {@link createTrainerControl} client threw.
 *
 * ⚠️ **By the error object, never by its message's words** (#724): a caller
 * telling a rider which result came back reads it here, so rewording the
 * message cannot change what the rider is told.
 */
export function controlRefusalOf(error: unknown): ControlRefusal | undefined {
  return typeof error === 'object' && error !== null ? refusals.get(error) : undefined;
}

function resultOf(code: number): ControlResult {
  switch (code) {
    case FTMS_RESULT_CODE.success:
      return 'success';
    case FTMS_RESULT_CODE.opCodeNotSupported:
      return 'op-code-not-supported';
    case FTMS_RESULT_CODE.invalidParameter:
      return 'invalid-parameter';
    case FTMS_RESULT_CODE.operationFailed:
      return 'operation-failed';
    case FTMS_RESULT_CODE.controlNotPermitted:
      return 'control-not-permitted';
    default:
      // Including 0x00, which is reserved. Anything unrecognised is NOT
      // success: a client that defaulted the other way would report a setpoint
      // as applied on the strength of a code it has no word for.
      return 'reserved';
  }
}

/**
 * Decode one Fitness Machine Control Point indication.
 *
 * @throws {SensorError} `malformed-payload` for a short value, or for a first
 * octet that is not `0x80`. A value that is not a Response Code is not a
 * response to anything, and treating it as one would correlate a setpoint
 * against noise.
 */
export function decodeControlResponse(value: DataView): ControlResponse {
  const reader = createPayloadReader(value, 'a Fitness Machine Control Point indication');
  const responseCode = reader.u8('response code op code');
  if (responseCode !== FTMS_OP_CODE.responseCode) {
    throw malformedPayload(
      `a Fitness Machine Control Point indication begins with 0x${responseCode.toString(
        16,
      )} rather than the response code op 0x80`,
    );
  }
  return {
    requestOpCode: reader.u8('request op code'),
    result: resultOf(reader.u8('result code')),
  };
}

/** One Fitness Machine Status notification, decoded. */
export type MachineStatus =
  | { readonly kind: 'reset' }
  | { readonly kind: 'stopped-or-paused' }
  | { readonly kind: 'stopped-by-safety-key' }
  | { readonly kind: 'started-or-resumed' }
  | { readonly kind: 'target-power-changed'; readonly target: number }
  | { readonly kind: 'target-resistance-changed'; readonly level: number }
  | { readonly kind: 'simulation-parameters-changed' }
  | { readonly kind: 'control-permission-lost' }
  /** A status this client does not model. Reported, never raised. */
  | { readonly kind: 'other'; readonly opCode: number };

/**
 * Decode one Fitness Machine Status notification.
 *
 * An op code this client does not model is reported as `other` rather than
 * raised: a machine that notifies a status about a procedure this program never
 * performs must not take the ride down.
 *
 * @throws {SensorError} `malformed-payload` for an empty notification, or for
 * one whose parameter is shorter than its op code promises.
 */
export function decodeFitnessMachineStatus(value: DataView): MachineStatus {
  const reader = createPayloadReader(value, 'a Fitness Machine Status notification');
  const opCode = reader.u8('status op code');
  switch (opCode) {
    case FITNESS_MACHINE_STATUS_OP_CODE.reset:
      return { kind: 'reset' };
    case FITNESS_MACHINE_STATUS_OP_CODE.stoppedOrPausedByUser:
      return { kind: 'stopped-or-paused' };
    case FITNESS_MACHINE_STATUS_OP_CODE.stoppedBySafetyKey:
      return { kind: 'stopped-by-safety-key' };
    case FITNESS_MACHINE_STATUS_OP_CODE.startedOrResumedByUser:
      return { kind: 'started-or-resumed' };
    case FITNESS_MACHINE_STATUS_OP_CODE.targetPowerChanged:
      return { kind: 'target-power-changed', target: reader.i16('new target power') };
    case FITNESS_MACHINE_STATUS_OP_CODE.targetResistanceChanged:
      return {
        kind: 'target-resistance-changed',
        level: reader.u8('new target resistance level') / RESISTANCE_UNITS_PER_LEVEL,
      };
    case FITNESS_MACHINE_STATUS_OP_CODE.simulationParametersChanged:
      return { kind: 'simulation-parameters-changed' };
    case FITNESS_MACHINE_STATUS_OP_CODE.controlPermissionLost:
      return { kind: 'control-permission-lost' };
    default:
      return { kind: 'other', opCode };
  }
}

// --- The client -------------------------------------------------------------

/**
 * What a transport has to supply for this client to drive a control point.
 *
 * Four methods, none of which names a platform type. `web-bluetooth/` fills it
 * from a `BluetoothRemoteGATTCharacteristic`; the simulator fills it from the
 * bench's own machine; a native stack (#15) fills it from
 * `BleClient.write(deviceId, service, characteristic, value)`. That is the
 * whole reason this lives in `protocol/`.
 */
export interface FitnessMachineChannel {
  /**
   * Configure the control point CCCD for **indications** — value `0x0002`.
   *
   * Called before the first write and again after a reconnection, because the
   * descriptor is per-connection. Idempotent from this client's side.
   */
  enableControlPointIndications(): Promise<void>;
  /** Control point indications, as the characteristic's own `DataView`. */
  onControlPointIndication(listener: (value: DataView) => void): Unsubscribe;
  /** Fitness Machine Status notifications, likewise. */
  onStatus(listener: (value: DataView) => void): Unsubscribe;
  /**
   * Write to the control point.
   *
   * @returns a promise that rejects with the **ATT error** when the write
   * itself was refused, and resolves when the machine acknowledged the write.
   * Resolving says nothing about the result: that arrives as an indication.
   *
   * ⚠️ **An implementation must use an acknowledged write** —
   * `writeValueWithResponse()` on Web Bluetooth, `write` rather than
   * `writeWithoutResponse` on a native stack. Filling this with an
   * unacknowledged write compiles, satisfies every test in this file, and
   * reintroduces exactly the fire-and-forget failure the client exists to
   * prevent: `CCCD Improperly Configured` and `Procedure Already In Progress`
   * would never reject, so an unwritten setpoint would be indistinguishable
   * from a machine that simply never answered.
   */
  writeControlPoint(value: Uint8Array): Promise<void>;
}

/**
 * What a {@link TrainerControl.letGo} achieved, as far as the machine said.
 *
 * ⚠️ **`stopped` is not "released".** It says the machine acknowledged the
 * Stop and nothing more: on the trainer #372 was measured on, an acknowledged
 * Stop left both a grade and an ERG target applied. Until #442 was re-scoped
 * the first variant was `reset`, and a reviewer who remembers that — or a
 * fallback that wrote a flat road — is reading the old file.
 */
export type TrainerRelease =
  /** `0x08` Stop, answered with success. Control is still held. */
  | { readonly kind: 'stopped' }
  /**
   * The Stop was refused or went unanswered, with control still held. The
   * machine is holding whatever it held; a screen says so.
   */
  | {
      readonly kind: 'incomplete';
      /** What the Stop was answered with, or that it was not answered. */
      readonly refusal: SensorError;
    };

/** Why this client stopped holding control. */
export type ControlLossReason =
  /** Another client took it, or the machine revoked it. */
  | 'permission-lost'
  /** This client's own Reset revoked it — FTMS §4.16.2.1. */
  | 'reset'
  /** The connection went. Control does not survive one. */
  | 'link-lost';

/**
 * What this client believes the trainer's ERG target to be.
 *
 * Three states rather than `Watts | undefined`, because "we do not know" is a
 * real and different answer from "there is none". After a timeout or a dropped
 * link the machine may or may not be holding the last target, and a UI that
 * showed the last confirmed figure would be telling the rider something nobody
 * confirmed.
 */
export type TargetPower =
  | { readonly kind: 'none' }
  | { readonly kind: 'confirmed'; readonly target: Watts }
  | { readonly kind: 'unknown'; readonly attempted: Watts };

/**
 * What this client may still believe about the ERG target once a Stop has been
 * **acknowledged**.
 *
 * ⚠️ **Not `none`.** Until PR #444's review both `stop()` and `letGo()` recorded
 * `none` here, and a reviewer who remembers that is reading the old file. The
 * trainer #372 was measured on answered the Stop `80 08 01` and kept holding its
 * ERG target, so `none` put *"No target set. The trainer is following your
 * effort."* on the ride screen while the machine held 200 W with no spiral
 * check behind it. An acknowledged Stop is evidence the machine received a
 * Stop, not that it let go — so a target this client had confirmed becomes one
 * it can no longer vouch for, which is what `unknown` already says. A client
 * that had set no target keeps `none`: a Stop cannot have left behind a target
 * that was never written.
 */
function targetAfterStop(before: TargetPower): TargetPower {
  return noLongerVouchedFor(before);
}

/** A confirmed target the machine may have left since: `unknown`. Any other stays as it is. */
function noLongerVouchedFor(before: TargetPower): TargetPower {
  return before.kind === 'confirmed' ? { kind: 'unknown', attempted: before.target } : before;
}

/**
 * A one-shot timer, injected.
 *
 * `protocol/` is platform-free, so there is no `setTimeout` here and no `Date`.
 * A transport that has one passes it in; the returned function cancels.
 */
export type ScheduleTimeout = (afterSeconds: Seconds, run: () => void) => () => void;

/**
 * How long a procedure may go unanswered before this client gives up on it.
 *
 * FTMS §4.16.4 defines when a procedure starts and completes but names no
 * timeout; the ATT transaction timeout underneath is 30 s. Five seconds is a
 * product choice rather than a protocol one: a rider whose ERG target has not
 * changed in five seconds has already noticed, and a client that waits 30 s
 * blocks every subsequent setpoint behind the one that hung.
 */
export const CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS = 5 as Seconds;

/** Per-write options for a setpoint — @see TrainerControl.setTargetPower. */
export interface ProcedureOptions {
  /**
   * How long to wait for the machine's answer, at most
   * {@link CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS}. Only shortens the wait,
   * and only where a `scheduleTimeout` was given; anything but a finite
   * positive number is ignored.
   */
  readonly answerWithinSeconds?: Seconds;
}

/**
 * What a rider is told when the machine answers `0x05` Control Not Permitted.
 *
 * `0x05` already has its own code — `control-not-held`, distinct from the
 * `control-rejected` every other refusal becomes — but a code is not an
 * instruction, and `apps/web`'s ride controller renders a `SensorError`'s
 * **message**. So the message has to be the actionable half, and #90's fifth
 * criterion asks for exactly that: it must *name the likely cause*.
 *
 * The likely cause is not a fault. FTMS §4.16.2 grants control to one client at
 * a time, and on a phone the other client is very often the rider's own second
 * cycling app, left running in the background, or the trainer manufacturer's
 * app, or a head unit that paired itself on the way past. "The trainer refused
 * the command" sends that rider to a support page about their trainer; this
 * sends them to the app switcher.
 *
 * ⚠️ **No device name, no address, and no other client's identity** — there is
 * nothing in the protocol that says who holds control, and SECURITY.md treats
 * naming a nearby device as in scope. The sentence is a list of the usual
 * suspects, not a claim about this one.
 */
export const CONTROL_NOT_PERMITTED_GUIDANCE =
  "another app is controlling this trainer, so it is ignoring this one. That is usually a second cycling app still running on this device, the trainer maker's own app, or a head unit that connected to it. Close or disconnect the other one, then reconnect here.";

export interface TrainerControlOptions {
  /**
   * The device's own Supported Power Range, **read from the device**. Required:
   * #43's acceptance criteria say an out-of-range target must be rejected using
   * the range the device reported and not a hard-coded assumption, and a
   * default here would be that assumption.
   */
  readonly powerRange: SupportedPowerRange;
  /**
   * The device's Supported Resistance Level Range. Without it
   * {@link TrainerControl.setTargetResistance} refuses, because a brake level
   * means nothing except relative to the range of the machine it is written to.
   */
  readonly resistanceRange?: SupportedResistanceLevelRange | undefined;
  /**
   * The machine's Feature characteristic. Supplied, ERG is gated on Target
   * Setting bit 3 and simulation on bit 13. Omitted, neither is gated — a
   * transport that has not read the Feature characteristic (#134) must not have
   * every setpoint refused.
   */
  readonly features?: FitnessMachineFeatures | undefined;
  /** Named on every error, so a bug report can say which trainer. */
  readonly deviceId?: string | undefined;
  /**
   * Request control again when the machine reports it lost. Defaults to `true`.
   *
   * ⚠️ Never after a **Reset**: this client's own reset deliberately gives
   * control up, and silently taking it back would defeat the procedure.
   *
   * A function is asked each time a `0xFF` Control Permission Lost arrives,
   * and nothing is requested when it answers `false` — #721. The ride
   * controller holds EVERY Request Control back while a trainer's forget is
   * in progress or still running late, the rider's and this one alike, and
   * this is how it reaches the one it does not send itself. Control lost
   * while it answers `false` stays lost: taking it back later is
   * {@link TrainerControl.requestControl}, which is a thing the rider does.
   */
  readonly reacquireControl?: boolean | (() => boolean) | undefined;
  /** See {@link ScheduleTimeout}. Omitted, procedures are not timed out. */
  readonly scheduleTimeout?: ScheduleTimeout | undefined;
}

export interface TrainerControl {
  /** Whether the machine has granted control and has not taken it back. */
  hasControl(): boolean;
  /** What this client believes the ERG target to be, and how sure it is. */
  targetPower(): TargetPower;
  /** Request control, enabling indications first if they are not on. */
  requestControl(): Promise<void>;
  /**
   * Set the ERG target.
   *
   * @returns the value actually written, after quantisation to the device's
   * minimum increment — which is not always the value asked for.
   * @throws {SensorError} `control-not-held`, `control-out-of-range`,
   * `capability-unsupported`, `control-rejected`, `control-timed-out` or
   * `not-connected`. It never resolves for a setpoint the machine did not
   * confirm.
   *
   * `options.answerWithinSeconds` shortens how long this one write waits for
   * the machine's answer (never longer than
   * {@link CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS}). The ride controller's
   * release passes it so a Stop queued behind its ease is not held for the
   * whole procedure timeout by a machine that does not answer.
   */
  setTargetPower(target: Watts, options?: ProcedureOptions): Promise<Watts>;
  /**
   * Set the brake level. @returns the quantised level actually written.
   *
   * @unwired no screen offers one, and that is a product decision rather than
   * an omission. This client drives a trainer two ways — an ERG target from a
   * workout (#14) and a gradient from a route (#362) — and both are quantities
   * a rider can reason about. A brake level means nothing except relative to
   * the range of the machine it is written to, so a control for it would be a
   * number with no units in front of somebody who is pedalling. It is
   * implemented because #43's criteria are about the *protocol* being complete,
   * and it is watched since #363 because a trainer command with no caller is
   * exactly the shape #362 had.
   */
  setTargetResistance(level: ResistanceLevel): Promise<ResistanceLevel>;
  /**
   * Set the simulated course conditions.
   *
   * Bounds each value (the grade to {@link MAX_PLAUSIBLE_GRADE_PERCENT}) and
   * refuses what is past it. ⚠️ **It does not bound how fast the grade
   * changes, and that is deliberate** (2026-12-15), for two reasons. This
   * client cannot know what grade the machine holds — not before it
   * connected, not after a Reset, not after an ERG target — so a step limit
   * here would be measured from a guess. And refusing a step would strand a
   * caller with no walk of its own: `rideFlat` (a workout's free stretch)
   * writes one flat road straight from ERG. The rate is bound
   * one level up, where the clock and the grade on the wire are: every grade
   * a ride writes leaves `apps/web/src/game/gradient.ts` §`send`, walked by
   * `@onyourleft/domain` §`limitGradeChange`, with two exceptions. One is
   * `rideFlat`. The other is the release at a ride's end
   * (`apps/web/src/ride/controller.ts` §`beginRelease`, #4424): one flat road
   * from a climb or an ERG target, then the Stop queued straight
   * behind it, because walking down from 25 % at 2 % a second would hold the
   * Stop back about twelve seconds, and going down is the easier way. From a
   * DESCENT a flat road is the heavier one, so there the release walks up to
   * it by the same `limitGradeChange` first, and steps only when the walk
   * cannot go on. A flat road is also what the next ride's
   * first walked write starts from. `check:wiring` holds the seam so that no
   * other production module reaches this method unseen.
   *
   * `options` as for {@link setTargetPower}.
   */
  setSimulationParameters(
    parameters: SimulationParameters,
    options?: ProcedureOptions,
  ): Promise<void>;
  /**
   * Stop the training session — `0x08` with control information `0x01`.
   *
   * ⚠️ **This ends the SESSION. It does not end the resistance.** This comment
   * once said it was "the deliberate way to end resistance" — a reviewer who
   * remembers that sentence is reading the old file. FTMS does not require a
   * machine to discard its target setting values on `0x08`, and the trainer
   * #372 was measured on keeps both kinds through an acknowledged Stop: a grade
   * (2026-09-19) and an ERG target it went on chasing (2026-09-21).
   *
   * The bare procedure. A workout handing the trainer to its replacement sends
   * it; the end of a ride is {@link letGo}, which sends the same op code and
   * marks the release. Both leave a confirmed target **unknown** rather than
   * none once the Stop is answered — `targetAfterStop` says why.
   * @see https://github.com/openzigs/onyourleft/issues/372
   */
  stop(): Promise<void>;
  /**
   * Let the trainer go at the end of a ride, a workout or an ERG session — the
   * one place in the program that decides what a release sends (#372).
   *
   * ⚠️ **Named `letGo` rather than `release` on purpose.** docs/agents/wiring-gate.md §4j's
   * `WIRE003` credits a call by member name, and production already calls a
   * `release()` on the screen wake lock and the map protocol — so a method
   * called `release` stayed green in that gate with every one of its own
   * callers deleted. Measured, not assumed.
   *
   * Sends `0x08` **Stop**. ⚠️ It sent `0x01` Reset in PR #442 as first
   * written, and a reviewer who remembers that is reading the old file: on
   * the owner's trainer a Reset was acknowledged `80 01 01` and the ERG target
   * stayed applied exactly as it did after a Stop — and the Reset had also
   * revoked control. The module header carries the measurements.
   *
   * Control is **kept**, so the next ride needs no fresh Request Control. What
   * a release still is, that a bare {@link stop} is not: from the moment the
   * Stop is written until this client next writes anything else, a `0xFF`
   * Control Permission Lost drops control **silently** — no
   * {@link onControlLost}, and no Request Control, whatever
   * `reacquireControl` says. The ride is over; taking the machine back is
   * {@link requestControl}, which is a thing the rider does.
   *
   * @throws {SensorError} `control-not-held` or `not-connected` when there is
   * nothing this client can send — including a Stop answered Control Not
   * Permitted, which is an involuntary loss and IS reported as one. Any other
   * refusal resolves `incomplete` rather than rejecting.
   */
  letGo(): Promise<TrainerRelease>;
  /**
   * Start or resume the training session.
   *
   * The counterpart of {@link stop}. A machine that has been stopped ignores
   * setpoints until it is started again, which is the second way a workout
   * player can find every target it sends going nowhere.
   */
  start(): Promise<void>;
  /**
   * Reset the machine to its defaults. ⚠️ Revokes this client's control, and
   * tells {@link onControlLost} so with the reason `reset`.
   *
   * ⚠️ **Not a release.** Nothing in the client sends one: PR #442 made the
   * end of a ride a Reset, and on the measured trainer it cleared nothing while
   * costing the rider their control. A release is {@link letGo}.
   */
  reset(): Promise<void>;
  /** Told whenever control is lost, with the reason. */
  onControlLost(listener: Listener<ControlLossReason>): Unsubscribe;
  /**
   * The link dropped.
   *
   * Called by the transport. Rejects the procedure in flight, drops the control
   * claim, and marks the target **unknown** rather than none — the machine is
   * still holding whatever it last accepted, and this client can no longer
   * change it. That is a state a UI has to be able to show.
   */
  linkLost(): void;
  /**
   * A new link came up.
   *
   * Also the transport's to call. Control is **not** restored: FTMS §4.16.2.1
   * ends control permission when the connection terminates, so the caller has
   * to `requestControl()` again — and the CCCD is per-connection too, so this
   * client re-enables indications on its next write rather than assuming the
   * descriptor survived.
   */
  linkRestored(): void;
  /**
   * Unsubscribe from the channel and refuse everything after.
   *
   * Rejects the procedure in flight, as {@link TrainerControl.linkLost} does
   * and for the same reason: the indication is unsubscribed here, so its answer
   * can no longer arrive, and `enqueue` chains every later call behind it.
   */
  close(): void;
}

interface Pending {
  readonly expectedOpCode: number;
  readonly resolve: (response: ControlResponse) => void;
  readonly reject: (error: SensorError) => void;
  readonly cancelTimeout: () => void;
}

export function createTrainerControl(
  channel: FitnessMachineChannel,
  options: TrainerControlOptions,
): TrainerControl {
  const { powerRange, resistanceRange, features, deviceId, scheduleTimeout } = options;
  const reacquireControl = options.reacquireControl ?? true;

  let held = false;
  /**
   * Set when a {@link TrainerControl.letGo} is about to write its Stop, and
   * cleared by the next procedure that is anything but a Stop — a granted
   * Request Control, a target, a gradient, a Start. While it is set a `0xFF`
   * Control Permission Lost drops control and is neither reported nor
   * re-requested against: taking control back after a ride has ended would be
   * the silent re-grab the release rules out.
   *
   * ⚠️ **Set before the write, not on its answer.** A `0xFF` arrives on the
   * Fitness Machine Status characteristic and the Stop's answer on the control
   * point, and nothing in BLE or FTMS orders two characteristics — PR #442's
   * review reproduced a `0xFF` beating the answer and being read as a loss.
   *
   * ⚠️ **Cleared by the next write, and that half is the one that matters.**
   * A Stop keeps control, so the next ride writes straight through this client
   * with no Request Control in between; a flag cleared only by Request Control
   * would have silenced a genuine loss for the whole of that ride.
   */
  let released = false;
  let indicationsEnabled = false;
  let linkUp = true;
  let closed = false;
  let target: TargetPower = { kind: 'none' };
  let pending: Pending | undefined;
  /**
   * Ends the wait of a procedure whose answer has come but whose GATT write is
   * still open; `linkLost()` and `close()` call it. @see runProcedure
   */
  let endOpenWrite: (() => void) | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const lossListeners: Array<Listener<ControlLossReason>> = [];

  const fail = (
    code: 'control-not-held' | 'control-rejected' | 'control-timed-out' | 'not-connected',
    message: string,
  ): SensorError =>
    new SensorError(code, message, deviceId === undefined ? undefined : { deviceId });

  const loseControl = (reason: ControlLossReason): void => {
    held = false;
    for (const listener of [...lossListeners]) {
      listener(reason);
    }
  };

  // --- The indication half, installed once and never per write --------------

  const settlePending = (response: ControlResponse): void => {
    const waiting = pending;
    if (waiting === undefined) {
      // An indication with nothing outstanding. FTMS serialises procedures, so
      // this is a machine talking out of turn; it is not this client's answer
      // to anything and is dropped rather than correlated against the next
      // write.
      return;
    }
    pending = undefined;
    waiting.cancelTimeout();
    if (response.requestOpCode !== waiting.expectedOpCode) {
      waiting.reject(
        fail(
          'control-rejected',
          `the machine answered op code 0x${response.requestOpCode.toString(
            16,
          )} while 0x${waiting.expectedOpCode.toString(16)} was outstanding`,
        ),
      );
      return;
    }
    waiting.resolve(response);
  };

  const stopIndications = channel.onControlPointIndication((value) => {
    let response: ControlResponse;
    try {
      response = decodeControlResponse(value);
    } catch {
      // An unreadable indication is a device fault and costs one procedure's
      // answer; it must not throw out of a notification handler.
      return;
    }
    settlePending(response);
  });

  const stopStatus = channel.onStatus((value) => {
    let status: MachineStatus;
    try {
      status = decodeFitnessMachineStatus(value);
    } catch {
      return;
    }
    if (status.kind === 'control-permission-lost') {
      if (released) {
        held = false;
        return;
      }
      target = { kind: 'none' };
      loseControl('permission-lost');
      const reacquire =
        typeof reacquireControl === 'function' ? reacquireControl() : reacquireControl;
      if (reacquire && linkUp && !closed) {
        void requestControl().catch(() => undefined);
      }
    }
  });

  // --- One procedure, awaited and correlated --------------------------------

  const runProcedure = async (
    request: ControlRequest,
    answerWithinSeconds: Seconds = CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
  ): Promise<ControlResponse> => {
    // Only a finite, positive number shortens the wait: NaN, 0 or a negative
    // would time the write out before the machine could answer it.
    const deadline = (
      Number.isFinite(answerWithinSeconds) && answerWithinSeconds > 0
        ? Math.min(answerWithinSeconds, CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS)
        : CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS
    ) as Seconds;
    if (request.opCode !== 'stop') {
      // This client is using control again, so a `0xFF` from here on is a loss
      // to report. @see released
      released = false;
    }
    if (closed || !linkUp) {
      throw fail('not-connected', 'a control point write needs a connection');
    }
    if (!indicationsEnabled) {
      // 0x2AD9 is indications, CCCD 0x0002. Before this, every write is an ATT
      // error at best.
      await channel.enableControlPointIndications();
      if (closed || !linkUp) {
        // ⚠️ Re-checked, because this is the one await that happens BEFORE the
        // indication waiter is armed — so a teardown landing here finds no
        // `pending` to reject, and the procedure would go on to arm a waiter
        // that `close()` has already unsubscribed, or to claim control on a
        // link that is down. Recording the CCCD as enabled would be wrong
        // twice over: it is per-connection, so a reconnection has to write it
        // again.
        throw fail('not-connected', 'a control point write needs a connection');
      }
      indicationsEnabled = true;
    }

    const bytes = encodeControlRequest(request);
    const expectedOpCode = opCodeOf(request);

    // ⚠️ Armed BEFORE the write, deliberately. A stack may dispatch the
    // indication before the write promise settles, and a client that subscribed
    // afterwards would wait for an answer it has already been given.
    const answered = new Promise<ControlResponse>((resolve, reject) => {
      const cancelTimeout =
        scheduleTimeout === undefined
          ? () => undefined
          : scheduleTimeout(deadline, () => {
              if (pending?.resolve === resolve) {
                pending = undefined;
              }
              reject(
                fail(
                  'control-timed-out',
                  `the machine did not answer op code 0x${expectedOpCode.toString(
                    16,
                  )} within ${String(deadline)} s`,
                ),
              );
            });
      pending = { expectedOpCode, resolve, reject, cancelTimeout };
    });

    // ⚠️ The write is raced against the answer's FAILURE, not awaited alone.
    // The procedure timeout above is armed before the write, so it bounds the
    // write as well as the indication: a GATT write that never settles would
    // otherwise hold this procedure — and every later call queued behind it —
    // for the rest of the ride, with no fault for anyone to show. The same
    // holds for a link that drops, or a client closed, while the write is
    // open: both reject the answer and cancel the timer, so the answer's
    // rejection, not the timer, has to end the wait. Whatever rejected it,
    // the `await answered` below reports it, and a write left settling after
    // that has nobody awaiting it.
    //
    // Any rejection of the answer ends the wait — a wrong op code included,
    // and then the next procedure's write may overlap the one still open.
    //
    // An answer that SUCCEEDS first still waits for its write: an indication
    // that beats the write's own promise must not let the next procedure's
    // GATT write overlap the open one on a stack that allows one GATT
    // operation at a time. The answer cancelled the timer, so a write that
    // then never settles would leave this procedure pending for good; the
    // link dropping or the client closing ends that wait too (`gone`, below),
    // reported as `not-connected`. A machine that answers a write the stack
    // never completes is not one we know of.
    //
    // The call is inside the `try`, so a channel that throws rather than
    // rejecting is still an ATT refusal, with the timer cancelled below.
    let wentAway = false;
    const gone = new Promise<void>((resolve) => {
      endOpenWrite = () => {
        wentAway = true;
        resolve();
      };
    });
    try {
      const written = channel.writeControlPoint(bytes);
      written.catch(() => undefined);
      await Promise.race([
        written,
        answered.then(
          async () => Promise.race([written, gone]),
          () => undefined,
        ),
      ]);
    } catch (cause) {
      // An ATT error — `CCCD Improperly Configured`, `Procedure Already In
      // Progress`, or a link that went while the write was in flight. FTMS
      // §4.16.4: a procedure is NOT started when the write returns an ATT
      // error, so nothing on the machine changed and the previously confirmed
      // setpoint still stands.
      const refused = new SensorError(
        'control-rejected',
        'the control point write was refused by the attribute protocol',
        { ...(deviceId === undefined ? {} : { deviceId }), cause },
      );
      refusals.set(refused, { by: 'attribute-protocol' });
      const waiting = pending;
      if (waiting?.expectedOpCode === expectedOpCode) {
        pending = undefined;
        waiting.cancelTimeout();
        waiting.reject(refused);
      }
      // Settled above, and nothing is awaiting it on this path.
      answered.catch(() => undefined);
      throw refused;
    } finally {
      endOpenWrite = undefined;
    }

    const response = await answered;
    if (wentAway) {
      // Answered, but the connection ended with the write still open.
      throw fail('not-connected', 'the connection ended while the control point write was open');
    }
    if (response.result === 'control-not-permitted') {
      // The routine case on a phone that reconnected. No status notification
      // arrives; the machine simply says no. A client that kept believing it
      // had control would write into the void for the rest of the ride.
      //
      // ⚠️ The held target is forgotten with it, and before a listener can read
      // it: whoever has the machine may have set anything since, and a target
      // left `confirmed` would still say so once control is granted again.
      // `unknown` and not the `none` a `0xFF` leaves: nothing was heard from
      // the machine but a refusal, so it may be holding that target yet.
      target = noLongerVouchedFor(target);
      loseControl('permission-lost');
      // ⚠️ NOT folded into the `control-rejected` branch below. `0x05` is the
      // one result code that says something a rider can act on, and swallowing
      // it into the generic "the machine refused op code 0x11" is how a
      // recoverable clash between two apps becomes a trainer that looks broken.
      throw fail(
        'control-not-held',
        `the machine refused op code 0x${expectedOpCode.toString(
          16,
        )} with Control Not Permitted: ${CONTROL_NOT_PERMITTED_GUIDANCE}`,
      );
    }
    if (response.result !== 'success') {
      const refused = fail(
        'control-rejected',
        `the machine refused op code 0x${expectedOpCode.toString(16)}: ${response.result}`,
      );
      refusals.set(refused, { by: 'machine', result: response.result });
      throw refused;
    }
    return response;
  };

  /** Serialised: this client never provokes Procedure Already In Progress. */
  const enqueue = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    // The chain must not be poisoned by a rejection, or one refused setpoint
    // would wedge every later one for the rest of the ride.
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  function requestControl(): Promise<void> {
    return enqueue(async () => {
      await runProcedure({ opCode: 'request-control' });
      held = true;
    });
  }

  const requireControl = (): void => {
    if (closed || !linkUp) {
      // Checked before the control claim so that a dropped link reads as a
      // dropped link. Both are true after `linkLost()`, and "not connected" is
      // the one a UI can act on.
      throw fail('not-connected', 'a control point write needs a connection');
    }
    if (!held) {
      throw fail(
        'control-not-held',
        'this client has not been granted control of the machine; a setpoint written now would be ignored rather than refused',
      );
    }
  };

  const requireFeature = (supported: boolean | undefined, what: string): void => {
    if (supported === false) {
      throw new SensorError(
        'capability-unsupported',
        `this machine's Fitness Machine Feature characteristic does not claim ${what}`,
        deviceId === undefined ? undefined : { deviceId },
      );
    }
  };

  /**
   * Round onto the device's own grid, measured from its minimum, never above
   * its maximum.
   *
   * Rounding up past the maximum is the failure worth naming: a device whose
   * range does not land on its own increment (0..998 in steps of 25) would
   * otherwise be handed 1000.
   */
  const quantise = (value: number, min: number, max: number, increment: number): number => {
    const steps = Math.round((value - min) / increment);
    const candidate = min + steps * increment;
    if (candidate > max) {
      return min + (steps - 1) * increment;
    }
    return candidate;
  };

  return {
    hasControl: () => held,
    targetPower: () => target,
    requestControl,

    setTargetPower(requested: Watts, options?: ProcedureOptions): Promise<Watts> {
      return enqueue(async () => {
        requireControl();
        requireFeature(features?.targetSetting.powerTarget, 'power target setting');
        if (requested > MAX_PLAUSIBLE_TARGET_POWER_WATTS) {
          throw outOfRange(
            `a target of ${String(requested)} W is above the ${String(
              MAX_PLAUSIBLE_TARGET_POWER_WATTS,
            )} W ceiling this client will write to a trainer`,
          );
        }
        if (requested < powerRange.minimum || requested > powerRange.maximum) {
          throw outOfRange(
            `a target of ${String(requested)} W is outside the ${String(
              powerRange.minimum,
            )}..${String(powerRange.maximum)} W range this device reported`,
          );
        }
        const quantised = watts(
          quantise(requested, powerRange.minimum, powerRange.maximum, powerRange.increment),
        );
        try {
          await runProcedure(
            { opCode: 'set-target-power', target: quantised },
            options?.answerWithinSeconds,
          );
        } catch (error) {
          if (error instanceof SensorError && error.code === 'control-timed-out') {
            // The machine may or may not have applied it. Saying "confirmed"
            // would be a claim nobody made; saying "none" would be one too.
            target = { kind: 'unknown', attempted: quantised };
          }
          throw error;
        }
        target = { kind: 'confirmed', target: quantised };
        return quantised;
      });
    },

    setTargetResistance(requested: ResistanceLevel): Promise<ResistanceLevel> {
      return enqueue(async () => {
        requireControl();
        requireFeature(features?.targetSetting.resistanceTarget, 'resistance target setting');
        if (resistanceRange === undefined) {
          throw new SensorError(
            'capability-unsupported',
            "a brake level means nothing except relative to the machine's own Supported Resistance Level Range, which was not read",
            deviceId === undefined ? undefined : { deviceId },
          );
        }
        if (requested < resistanceRange.minimum || requested > resistanceRange.maximum) {
          throw outOfRange(
            `a resistance level of ${String(requested)} is outside the ${String(
              resistanceRange.minimum,
            )}..${String(resistanceRange.maximum)} range this device reported`,
          );
        }
        if (requested > MAX_ENCODABLE_RESISTANCE_LEVEL) {
          throw outOfRange(
            `a resistance level of ${String(requested)} is above ${String(
              MAX_ENCODABLE_RESISTANCE_LEVEL,
            )}, which is the most the uint8 Set Target Resistance Level parameter can carry`,
          );
        }
        const quantised = resistanceLevel(
          quantise(
            requested,
            resistanceRange.minimum,
            // ⚠️ The effective maximum is the smaller of what the device
            // advertised and what the wire field can carry. `quantise` rounds
            // to the *nearest* step, so a grid that does not land on its own
            // maximum (0.6 in steps of 25) rounds a level both guards above
            // admitted up past the uint8 ceiling. Capping here steps back down
            // onto the grid, rather than failing two layers away in
            // `encodeControlRequest` with a message about a parameter the
            // caller never named.
            Math.min(resistanceRange.maximum, MAX_ENCODABLE_RESISTANCE_LEVEL),
            resistanceRange.increment,
          ),
        );
        await runProcedure({ opCode: 'set-target-resistance', level: quantised });
        return quantised;
      });
    },

    setSimulationParameters(
      parameters: SimulationParameters,
      options?: ProcedureOptions,
    ): Promise<void> {
      return enqueue(async () => {
        requireControl();
        requireFeature(
          features?.targetSetting.indoorBikeSimulationParameters,
          'indoor bike simulation parameters',
        );
        // ⚠️ #4281: every bound below is written so that NaN FAILS it. A plain
        // `x > max` is false for NaN, so a NaN grade, wind, Crr or Cw used to
        // pass here and reach the encoder, which wrote it as 0.
        if (
          !Number.isFinite(parameters.grade) ||
          Math.abs(parameters.grade) > MAX_PLAUSIBLE_GRADE_PERCENT
        ) {
          throw outOfRange(
            `a gradient of ${String(parameters.grade)} % is beyond the ±${String(
              MAX_PLAUSIBLE_GRADE_PERCENT,
            )} % this client will simulate`,
          );
        }
        const crr = parameters.rollingResistanceCoefficient;
        if (
          crr !== undefined &&
          (!Number.isFinite(crr) || crr < 0 || crr > MAX_ROLLING_RESISTANCE_COEFFICIENT)
        ) {
          throw outOfRange(
            `a rolling resistance coefficient of ${String(crr)} is outside 0..${String(
              MAX_ROLLING_RESISTANCE_COEFFICIENT,
            )}`,
          );
        }
        const cw = parameters.windResistanceCoefficient;
        if (
          cw !== undefined &&
          (!Number.isFinite(cw) || cw < 0 || cw > MAX_WIND_RESISTANCE_COEFFICIENT)
        ) {
          throw outOfRange(
            `a wind resistance coefficient of ${String(cw)} is outside 0..${String(
              MAX_WIND_RESISTANCE_COEFFICIENT,
            )}`,
          );
        }
        const wind = parameters.windSpeed;
        if (
          wind !== undefined &&
          (!Number.isFinite(wind) || Math.abs(wind) > MAX_PLAUSIBLE_WIND_SPEED_METRES_PER_SECOND)
        ) {
          throw outOfRange(
            `a wind speed of ${String(wind)} m/s is beyond the ±${String(
              MAX_PLAUSIBLE_WIND_SPEED_METRES_PER_SECOND,
            )} m/s this client will simulate`,
          );
        }
        // ⚠️ #722's review: a gradient takes the machine out of ERG, so an ERG
        // target this client had CONFIRMED is no longer one it can vouch for.
        // Until then `targetPower()` went on saying `confirmed 250 W` while the
        // machine simulated a hill, and a caller comparing a new ERG target
        // against it — `ride/controller.ts` §`mustWaitForForget`'s ease — could
        // read a raise above a gentle grade as an ease below 250 W. `unknown`,
        // not `none`: on the trainer #372 measured, a Stop left an ERG target
        // applied, so nothing here says the machine dropped it either
        // (@see targetAfterStop). Set when the write is ATTEMPTED, before the
        // wire, so a gradient that times out, or is refused once its bytes
        // went, cannot leave a stale `confirmed` behind either.
        if (target.kind === 'confirmed') {
          target = { kind: 'unknown', attempted: target.target };
        }
        await runProcedure(
          {
            opCode: 'set-simulation-parameters',
            parameters: {
              ...parameters,
              windSpeed: parameters.windSpeed ?? metresPerSecond(0),
            },
          },
          options?.answerWithinSeconds,
        );
      });
    },

    stop(): Promise<void> {
      return enqueue(async () => {
        requireControl();
        await runProcedure({ opCode: 'stop' });
        target = targetAfterStop(target);
      });
    },

    start(): Promise<void> {
      return enqueue(async () => {
        requireControl();
        await runProcedure({ opCode: 'start-or-resume' });
      });
    },

    letGo(): Promise<TrainerRelease> {
      return enqueue(async (): Promise<TrainerRelease> => {
        requireControl();
        // ⚠️ Before the Stop is written, not on its answer — `released` says
        // why.
        released = true;
        try {
          await runProcedure({ opCode: 'stop' });
        } catch (error) {
          if (!(error instanceof SensorError) || error.code === 'control-not-held') {
            // Control Not Permitted: somebody else had the machine, and
            // `runProcedure` has already reported that as the loss it is.
            // Anything that is not a SensorError is a programming error and is
            // not quietly turned into an outcome.
            throw error;
          }
          return { kind: 'incomplete', refusal: error };
        }
        target = targetAfterStop(target);
        return { kind: 'stopped' };
      });
    },

    reset(): Promise<void> {
      return enqueue(async () => {
        requireControl();
        await runProcedure({ opCode: 'reset' });
        // FTMS §4.16.2.1: control permission ends when the client initiates a
        // Reset. The machine is now ignoring this client, and a workout player
        // that reset between intervals would send every later target into the
        // void. `reacquireControl` deliberately does not apply.
        target = { kind: 'none' };
        loseControl('reset');
      });
    },

    onControlLost(listener): Unsubscribe {
      lossListeners.push(listener);
      return () => {
        const index = lossListeners.indexOf(listener);
        if (index !== -1) {
          lossListeners.splice(index, 1);
        }
      };
    },

    linkLost(): void {
      linkUp = false;
      indicationsEnabled = false;
      endOpenWrite?.();
      const waiting = pending;
      pending = undefined;
      if (waiting !== undefined) {
        waiting.cancelTimeout();
        waiting.reject(fail('not-connected', 'the link dropped while a procedure was outstanding'));
      }
      if (target.kind === 'confirmed') {
        // The machine is still holding it and this client can no longer change
        // it. "Confirmed" would tell a UI everything is fine.
        target = { kind: 'unknown', attempted: target.target };
      }
      loseControl('link-lost');
    },

    linkRestored(): void {
      linkUp = true;
      // Deliberately not `held = true`. Nothing about a new connection grants
      // control, and a client that assumed otherwise would write setpoints the
      // machine ignores — which is the failure this whole file is about.
      // `indicationsEnabled` is already false; the CCCD is per-connection.
    },

    close(): void {
      closed = true;
      endOpenWrite?.();
      stopIndications();
      stopStatus();
      // The indication is unsubscribed above, so the answer this procedure is
      // waiting on can no longer arrive by any route. Left pending it never
      // settles — and `enqueue` chains every later call behind it, so one
      // orphaned procedure wedges the client rather than failing locally.
      const waiting = pending;
      pending = undefined;
      if (waiting !== undefined) {
        waiting.cancelTimeout();
        waiting.reject(
          fail('not-connected', 'the client was closed while a procedure was outstanding'),
        );
      }
      lossListeners.splice(0);
      held = false;
    },
  };
}
