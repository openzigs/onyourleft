// SPDX-License-Identifier: Apache-2.0

/**
 * `@onyourleft/sensors/protocol` — the GATT profile clients.
 *
 * Heart Rate (0x180D), Cycling Speed and Cadence (0x1816), Cycling Power
 * (0x1818), the Fitness Machine Service (0x1826) and the Battery Service
 * (0x180F, a decoder only, #2046): the half of the sensor
 * stack that turns an untrusted little-endian GATT payload into branded domain
 * quantities.
 *
 * FTMS (#43) is the one that also **writes**. Its control point applies
 * physical resistance to a person who is pedalling, which CLAUDE.md §6 calls a
 * safety problem rather than only a security one, so it arrived with its own
 * issue and its own review and it is split across two files:
 * `fitness-machine.ts` reads, `fitness-machine-control.ts` writes.
 *
 * ## Why this is a third directory rather than part of `src/` or `web-bluetooth/`
 *
 * `README.md` promises that *"the parsing in #41–#43 is the half that must not
 * be written twice"* — the Web Bluetooth adapter (#40) and the Capacitor plugin
 * over CoreBluetooth and Android BLE (#15) both hand it bytes and get
 * measurements back. That rules out `web-bluetooth/`, which would make the
 * native stacks depend on the browser one. And `src/` bars a service UUID and a
 * `DataView` of GATT payload by its own rule, because #39's *abstraction* must
 * not know a wire format.
 *
 * So this directory sits beside both, arriving the way `web-bluetooth/` did:
 * its own place in `eslint.config.js`, and its own paths in the package's two
 * tsconfig programs. It is **platform-free** — compiled by
 * `tsconfig.platform-free.json` with `lib: ["ES2024"]` and `types: []`, so
 * `navigator`, `window` and `BluetoothRemoteGATTCharacteristic` cannot be named
 * here any more than in `src/`. `DataView` is an ECMAScript built-in, which is
 * the whole reason a decoder can be platform-free at all.
 *
 * ## Every UUID was re-read from the primary source
 *
 * #41 requires it, and the values in both issue bodies were corroborated during
 * planning rather than read from the specification. Every constant below was
 * read on **2026-09-04** from the Bluetooth SIG's own machine-readable assigned
 * numbers — `bluetooth-SIG/public`, `assigned_numbers/uuids/service_uuids.yaml`
 * and `characteristic_uuids.yaml` — and all ten matched. The transcription into
 * 128-bit form is checked rather than trusted:
 * `web-bluetooth/src/protocol-registry.test.ts` asserts each literal equals
 * `canonicalUuid` of its 16-bit number. `../README.md` §"The protocol clients"
 * carries the table.
 *
 * ## Sensor data is untrusted input
 *
 * Every read is bounds-checked and every failure is a
 * `SensorError('malformed-payload')` — never a bare `RangeError`, never an
 * out-of-bounds `DataView` read. A flag claiming a field the buffer does not
 * contain is the obvious attack on a flags-gated variable-length
 * characteristic, and the FIT decoder (#125) set the posture this follows.
 */

// --- The seam, and the UUID normalisation every layer compares through ------

export type { GattProfile, MeasurementSink, MeasurementValueFor } from './profile';

export type { GattUuid } from './uuid';

export { canonicalUuid } from './uuid';

// --- Reading a payload defensively ------------------------------------------

export type { PayloadReader } from './payload';

export { createPayloadReader, flagSet, malformedPayload } from './payload';

// --- Per-link derivation state ----------------------------------------------

export type { DerivationStore } from './derivation';

export { createDerivationStore } from './derivation';

// --- Heart Rate Service (0x180D) --------------------------------------------

export type { HeartRateReading, SensorContact } from './heart-rate';

export {
  BODY_SENSOR_LOCATION,
  decodeHeartRateMeasurement,
  HEART_RATE_MEASUREMENT,
  HEART_RATE_SERVICE,
  heartRateProfile,
  MAX_PLAUSIBLE_HEART_RATE_BPM,
} from './heart-rate';

// --- Battery Service (0x180F) -----------------------------------------------
//
// A decoder only (#2046): a battery level is not a `MeasurementCapability`, so
// no profile carries it across the transport boundary yet.

export type { BatteryLevelError, BatteryLevelResult } from './battery';

export {
  BATTERY_LEVEL,
  BATTERY_SERVICE,
  MAX_BATTERY_LEVEL_PERCENT,
  parseBatteryLevel,
} from './battery';

// --- Cycling Speed and Cadence Service (0x1816) -----------------------------

export type { CscFeatures, CscReading } from './cycling-speed-cadence';

export {
  createCyclingSpeedCadenceProfile,
  CSC_CRANK_COUNTER,
  CSC_FEATURE,
  CSC_MEASUREMENT,
  CSC_WHEEL_COUNTER,
  CYCLING_SPEED_CADENCE_SERVICE,
  decodeCscFeature,
  decodeCscMeasurement,
} from './cycling-speed-cadence';

// --- Fitness Machine Service (0x1826) ---------------------------------------

export type {
  FitnessMachineFeatureBits,
  FitnessMachineFeatures,
  IndoorBikeDataReading,
  SupportedPowerRange,
  SupportedResistanceLevelRange,
  TargetSettingFeatureBits,
} from './fitness-machine';

export {
  createIndoorBikeDataProfile,
  decodeFitnessMachineFeature,
  decodeIndoorBikeData,
  decodeSupportedPowerRange,
  decodeSupportedResistanceLevelRange,
  FITNESS_MACHINE_CONTROL_POINT,
  FITNESS_MACHINE_FEATURE,
  FITNESS_MACHINE_SERVICE,
  FITNESS_MACHINE_STATUS,
  fitnessMachineCapabilities,
  INDOOR_BIKE_DATA,
  INDOOR_BIKE_DATA_FLAG,
  MAX_PLAUSIBLE_TARGET_POWER_WATTS,
  SUPPORTED_POWER_RANGE,
  SUPPORTED_RESISTANCE_LEVEL_RANGE,
} from './fitness-machine';

// --- The Fitness Machine Control Point (0x2AD9) -----------------------------

export type {
  ControlLossReason,
  ControlRefusal,
  ControlRequest,
  ControlResponse,
  ControlResult,
  FitnessMachineChannel,
  MachineStatus,
  ScheduleTimeout,
  SimulationParameters,
  ProcedureOptions,
  TargetPower,
  TrainerControl,
  TrainerControlOptions,
  TrainerRelease,
} from './fitness-machine-control';

export {
  CONTROL_NOT_PERMITTED_GUIDANCE,
  CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
  controlRefusalOf,
  createTrainerControl,
  decodeControlResponse,
  decodeFitnessMachineStatus,
  encodeControlRequest,
  FITNESS_MACHINE_STATUS_OP_CODE,
  FTMS_OP_CODE,
  FTMS_RESULT_CODE,
  MAX_ENCODABLE_RESISTANCE_LEVEL,
  MAX_PLAUSIBLE_GRADE_PERCENT,
} from './fitness-machine-control';

// --- Driving simulation mode from a route (#90) ------------------------------
//
// Two halves, and neither is the gradient itself: `@onyourleft/domain`
// §`createSimulationDriver` decides *what* gradient and *when*, which is
// arithmetic; this decides how to get it onto a control point that runs one
// procedure at a time without a backlog forming. The choice of control point,
// where a machine offers more than one, is the third.

export type {
  SimulationSink,
  SimulationWriter,
  SimulationWriterOptions,
} from './simulation-writer';

export { createSimulationWriter } from './simulation-writer';

export type { TrainerControlChoice } from './trainer-control-choice';

export { chooseTrainerControl, WAHOO_TRAINER_CONTROL_POINT } from './trainer-control-choice';

// --- Cycling Power Service (0x1818) -----------------------------------------

export type {
  AccumulatedTorqueSource,
  CyclingPowerAccumulation,
  CyclingPowerFeatures,
  CyclingPowerReading,
  ExtremeMagnitudes,
  PedalPowerBalanceReference,
} from './cycling-power';

export {
  accumulate,
  createCyclingPowerProfile,
  CYCLING_POWER_CRANK_COUNTER,
  CYCLING_POWER_FEATURE,
  CYCLING_POWER_MEASUREMENT,
  CYCLING_POWER_SENSOR_LOCATION,
  CYCLING_POWER_SERVICE,
  CYCLING_POWER_WHEEL_COUNTER,
  cyclingPowerCapabilities,
  decodeCyclingPowerFeature,
  decodeCyclingPowerMeasurement,
  MAX_PLAUSIBLE_POWER_WATTS,
} from './cycling-power';

// --- The ERG target writer (#14) --------------------------------------------
//
// The sibling of the simulation writer. Same coalescing, plus an outcome per
// offer so an interval boundary can be awaited — and an `ErgSink` that cannot
// reach `reset`, which is FTMS §4.16.2.1's trap closed by the type.

export type { ErgSink, ErgWriteOutcome, ErgWriter } from './erg-writer';

export { createErgWriter } from './erg-writer';

// --- OpenBikeControl v1 (#1822) ---------------------------------------------
//
// A steering and button controller, not a sensor and not a trainer: its codec
// turns a button-state notification into steer and button events and builds
// the app-information message. Nothing in it can reach the trainer-command
// seam above.

export type {
  ButtonEvent,
  ButtonStateError,
  ButtonStateResult,
  OpenBikeControlEvent,
  SteerEvent,
  SteeringAngleEvent,
  SteeringAngleUnavailableEvent,
} from './open-bike-control';

export {
  encodeAppInformation,
  MAX_BUTTON_STATE_OCTETS,
  MAX_STEERING_ANGLE_DEGREES,
  OPEN_BIKE_CONTROL_APP_ID,
  OPEN_BIKE_CONTROL_APP_INFORMATION,
  OPEN_BIKE_CONTROL_BUTTON,
  OPEN_BIKE_CONTROL_BUTTON_STATE,
  OPEN_BIKE_CONTROL_HAPTIC,
  OPEN_BIKE_CONTROL_SERVICE,
  parseButtonState,
} from './open-bike-control';
