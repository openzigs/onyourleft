// SPDX-License-Identifier: Apache-2.0

/**
 * The Fitness Machine Control Point, which is a protocol and not a write.
 *
 * Every test here is about a way a fire-and-forget implementation looks correct
 * and is not: it writes a target, the trainer ignores it, and the screen says
 * the rider is holding 250 W while the trainer holds whatever it held before.
 * The device side is a scripted machine here and the #44 simulator in
 * `fitness-machine-simulator.test.ts`; neither needs hardware.
 */

import type {
  GradePercent,
  MetresPerSecond,
  ResistanceLevel,
  Seconds,
  Watts,
} from '@onyourleft/domain';
import { gradePercent, metresPerSecond, resistanceLevel, seconds, watts } from '@onyourleft/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isSensorError, SensorError } from '../../src/errors';
import type { Unsubscribe } from '../../src/subscription';

import {
  createTrainerControl,
  CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
  decodeControlResponse,
  decodeFitnessMachineStatus,
  encodeControlRequest,
  FTMS_OP_CODE,
  FTMS_RESULT_CODE,
  MAX_ENCODABLE_RESISTANCE_LEVEL,
  MAX_PLAUSIBLE_GRADE_PERCENT,
  type ControlLossReason,
  type ControlRequest,
  type FitnessMachineChannel,
  type SimulationParameters,
  type TrainerControl,
  type TrainerControlOptions,
} from './fitness-machine-control';
import {
  decodeFitnessMachineFeature,
  decodeSupportedPowerRange,
  type SupportedPowerRange,
} from './fitness-machine';
import { createPayloadWriter } from './testing';

// --- A scripted machine on the other end of the ATT bearer -------------------

/**
 * A trainer that answers exactly what the test tells it to, and records what it
 * was written.
 *
 * By default it answers **synchronously inside the write**, before the write
 * promise resolves. That ordering is deliberate and it is the one that catches
 * a client which subscribes to the indication *after* awaiting its write: a
 * real stack can dispatch the indication before `writeValue` settles, and such
 * a client waits for ever for a response it has already been sent.
 */
interface ScriptedMachine {
  readonly channel: FitnessMachineChannel;
  readonly writes: Uint8Array[];
  indicationsEnabled: boolean;
  /** What to answer the next write with, by request op code. */
  answer(opCode: number, result: number): void;
  /** Answer nothing at all, so the procedure never completes. */
  goSilent(): void;
  /**
   * Hold the CCCD write open, and return the release.
   *
   * The one await inside a procedure that happens *before* the client arms its
   * indication waiter, so it is the window in which a teardown can land on a
   * procedure that does not yet exist to be rejected.
   */
  holdIndicationEnable(): () => void;
  /** Reject the ATT write itself, as an ATT error does. */
  refuseWrites(error: Error): void;
  /**
   * Leave the ATT write itself unsettled — neither resolved nor rejected —
   * and answer nothing, until the returned release. A stack whose GATT write
   * never comes back.
   */
  hangWrites(): () => void;
  /** Push a Fitness Machine Status notification. */
  status(bytes: Uint8Array): void;
  /** Deliver a control point indication out of band. */
  indicate(bytes: Uint8Array): void;
}

function scriptedMachine(): ScriptedMachine {
  const writes: Uint8Array[] = [];
  const indicationListeners: Array<(value: DataView) => void> = [];
  const statusListeners: Array<(value: DataView) => void> = [];
  const answers = new Map<number, number>();
  let silent = false;
  let writeError: Error | undefined;
  let hanging = false;
  let enableGate: Promise<void> | undefined;
  let releaseEnable: (() => void) | undefined;

  const viewOf = (bytes: Uint8Array): DataView =>
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const emitIndication = (bytes: Uint8Array): void => {
    for (const listener of [...indicationListeners]) {
      listener(viewOf(bytes));
    }
  };

  const machine: ScriptedMachine = {
    writes,
    indicationsEnabled: false,
    channel: {
      enableControlPointIndications: async () => {
        if (enableGate !== undefined) {
          await enableGate;
        }
        machine.indicationsEnabled = true;
      },
      onControlPointIndication(listener): Unsubscribe {
        indicationListeners.push(listener);
        return () => {
          indicationListeners.splice(indicationListeners.indexOf(listener), 1);
        };
      },
      onStatus(listener): Unsubscribe {
        statusListeners.push(listener);
        return () => {
          statusListeners.splice(statusListeners.indexOf(listener), 1);
        };
      },
      writeControlPoint(value): Promise<void> {
        if (writeError !== undefined) {
          return Promise.reject(writeError);
        }
        if (!machine.indicationsEnabled) {
          // Core Spec Supplement Part B §1.2: writing before the CCCD is
          // configured for indication is an ATT error, not a result code.
          return Promise.reject(new Error('CCCD Improperly Configured'));
        }
        writes.push(value.slice());
        if (hanging) {
          return new Promise<void>(() => undefined);
        }
        if (!silent) {
          const requestOpCode = value[0] ?? 0;
          emitIndication(
            Uint8Array.from([
              FTMS_OP_CODE.responseCode,
              requestOpCode,
              answers.get(requestOpCode) ?? FTMS_RESULT_CODE.success,
            ]),
          );
        }
        return Promise.resolve();
      },
    },
    answer(opCode, result) {
      answers.set(opCode, result);
    },
    goSilent() {
      silent = true;
    },
    holdIndicationEnable() {
      enableGate = new Promise<void>((resolve) => {
        releaseEnable = resolve;
      });
      return () => {
        enableGate = undefined;
        releaseEnable?.();
      };
    },
    refuseWrites(error) {
      writeError = error;
    },
    hangWrites() {
      hanging = true;
      return () => {
        hanging = false;
      };
    },
    status(bytes) {
      for (const listener of [...statusListeners]) {
        listener(viewOf(bytes));
      }
    },
    indicate: emitIndication,
  };
  return machine;
}

const POWER_RANGE: SupportedPowerRange = decodeSupportedPowerRange(
  createPayloadWriter().i16(0).i16(1000).u16(5).view(),
);

const RESISTANCE_RANGE = {
  minimum: resistanceLevel(1),
  maximum: resistanceLevel(20),
  increment: resistanceLevel(0.5),
};

let machine: ScriptedMachine;

beforeEach(() => {
  machine = scriptedMachine();
});

function control(options?: Partial<TrainerControlOptions>) {
  return createTrainerControl(machine.channel, { powerRange: POWER_RANGE, ...options });
}

/**
 * Let the queued procedure actually start.
 *
 * Writes are serialised through a promise chain, so a call made synchronously
 * has not reached the control point yet. A test that scripted a fault before
 * this would be testing the check that happens *before* the write, which is a
 * different test.
 */
async function inFlight(): Promise<void> {
  for (let tick = 0; tick < 10; tick += 1) {
    await Promise.resolve();
  }
}

/**
 * Whether `promise` settles at all, within a bounded number of microtask ticks.
 *
 * A procedure that is never settled does not fail — it hangs, and every later
 * call queued behind it hangs with it. Asserting on this rather than awaiting
 * the promise is what makes that failure read as a red assertion in
 * milliseconds instead of a test-runner timeout.
 */
async function settles(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  const observed = promise.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  for (let tick = 0; tick < 50 && !done; tick += 1) {
    await Promise.resolve();
  }
  await (done ? observed : Promise.resolve());
  return done;
}

// --- The wire format --------------------------------------------------------

describe('encoding a control point request', () => {
  it('encodes Request Control as a single op code octet', () => {
    expect([...encodeControlRequest({ opCode: 'request-control' })]).toStrictEqual([0x00]);
  });

  it('encodes Reset as a single op code octet', () => {
    expect([...encodeControlRequest({ opCode: 'reset' })]).toStrictEqual([0x01]);
  });

  it('encodes Set Target Power as a little-endian sint16 of watts', () => {
    expect([
      ...encodeControlRequest({ opCode: 'set-target-power', target: watts(250) }),
    ]).toStrictEqual([0x05, 0xfa, 0x00]);
  });

  it('encodes a target of zero, which is a legitimate ERG setpoint', () => {
    expect([
      ...encodeControlRequest({ opCode: 'set-target-power', target: watts(0) }),
    ]).toStrictEqual([0x05, 0x00, 0x00]);
  });

  it('encodes Set Target Resistance Level as a uint8 at a resolution of 0.1', () => {
    expect([
      ...encodeControlRequest({ opCode: 'set-target-resistance', level: resistanceLevel(7.5) }),
    ]).toStrictEqual([0x04, 75]);
  });

  it('encodes Stop with control information 0x01, and Pause with 0x02', () => {
    expect([...encodeControlRequest({ opCode: 'stop' })]).toStrictEqual([0x08, 0x01]);
    expect([...encodeControlRequest({ opCode: 'pause' })]).toStrictEqual([0x08, 0x02]);
  });

  it('encodes Start or Resume as a single op code octet', () => {
    expect([...encodeControlRequest({ opCode: 'start-or-resume' })]).toStrictEqual([0x07]);
  });

  it('refuses to encode a parameter the wire field cannot carry', () => {
    // The encoder checks as well as the client, so a caller that reaches for it
    // directly gets the same refusal. A truncated octet is a setpoint the rider
    // did not ask for.
    expect(() =>
      encodeControlRequest({ opCode: 'set-target-resistance', level: resistanceLevel(30) }),
    ).toThrow(SensorError);
    expect(() =>
      encodeControlRequest({ opCode: 'set-target-power', target: watts(40_000) }),
    ).toThrow(/target power/);
  });
});

describe('encoding the simulation parameter array — the sign is the whole test', () => {
  it('encodes a POSITIVE grade as a positive little-endian sint16 at 0.01 %', () => {
    const bytes = encodeControlRequest({
      opCode: 'set-simulation-parameters',
      parameters: { grade: gradePercent(8.5) },
    });

    // 8.5 % ÷ 0.01 = 850 = 0x0352, least significant octet first.
    expect([...bytes]).toStrictEqual([0x11, 0x00, 0x00, 0x52, 0x03, 40, 51]);
  });

  it('encodes a NEGATIVE grade as twos complement — a descent must not become a climb', () => {
    const bytes = encodeControlRequest({
      opCode: 'set-simulation-parameters',
      parameters: { grade: gradePercent(-8.5) },
    });

    // -850 as a sint16 is 0xFCAE.
    expect([...bytes]).toStrictEqual([0x11, 0x00, 0x00, 0xae, 0xfc, 40, 51]);
  });

  it('round-trips the sign back out of the octets it wrote', () => {
    for (const grade of [-30, -8.5, -0.01, 0, 0.01, 8.5, 30]) {
      const bytes = encodeControlRequest({
        opCode: 'set-simulation-parameters',
        parameters: { grade: gradePercent(grade) },
      });
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

      expect(view.getInt16(3, true) / 100).toBeCloseTo(grade, 10);
    }
  });

  it('encodes wind speed at 0.001 m/s and the two coefficients at their own resolutions', () => {
    const bytes = encodeControlRequest({
      opCode: 'set-simulation-parameters',
      parameters: {
        grade: gradePercent(0),
        windSpeed: metresPerSecond(2.5),
        rollingResistanceCoefficient: 0.0033,
        windResistanceCoefficient: 0.63,
      },
    });

    // 2.5 ÷ 0.001 = 2500 = 0x09C4; 0.0033 ÷ 0.0001 = 33; 0.63 ÷ 0.01 = 63.
    expect([...bytes]).toStrictEqual([0x11, 0xc4, 0x09, 0x00, 0x00, 33, 63]);
  });
});

describe('decoding the response indication', () => {
  it('reads the response code op, the request op and the result', () => {
    const bytes = Uint8Array.from([0x80, 0x05, 0x01]);

    expect(
      decodeControlResponse(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    ).toStrictEqual({ requestOpCode: 0x05, result: 'success' });
  });

  it.each([
    [FTMS_RESULT_CODE.opCodeNotSupported, 'op-code-not-supported'],
    [FTMS_RESULT_CODE.invalidParameter, 'invalid-parameter'],
    [FTMS_RESULT_CODE.operationFailed, 'operation-failed'],
    [FTMS_RESULT_CODE.controlNotPermitted, 'control-not-permitted'],
  ])('maps result code %i to %s', (code, expected) => {
    const bytes = Uint8Array.from([0x80, 0x05, code]);

    expect(
      decodeControlResponse(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)).result,
    ).toBe(expected);
  });

  it('maps a reserved result code to "reserved" and NOT to success', () => {
    // 0x06-0xFF are reserved for future use. A decoder that treated anything it
    // did not recognise as success would report an applied setpoint for a
    // machine that said something it has no word for.
    const bytes = Uint8Array.from([0x80, 0x05, 0x42]);

    expect(
      decodeControlResponse(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)).result,
    ).toBe('reserved');
  });

  it('rejects an indication whose first octet is not the Response Code op', () => {
    const bytes = Uint8Array.from([0x05, 0x05, 0x01]);

    expect(() =>
      decodeControlResponse(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    ).toThrow(/response code/i);
  });

  it('rejects a truncated indication rather than reading past the end', () => {
    const bytes = Uint8Array.from([0x80, 0x05]);

    expect(() =>
      decodeControlResponse(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    ).toThrow();
  });
});

describe('decoding a Fitness Machine Status notification', () => {
  const decode = (...octets: number[]) => {
    const bytes = Uint8Array.from(octets);
    return decodeFitnessMachineStatus(
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    );
  };

  it('reads Control Permission Lost, which is 0xFF at the TOP of the range', () => {
    expect(decode(0xff)).toStrictEqual({ kind: 'control-permission-lost' });
  });

  it('reads Target Power Changed and its new sint16 target', () => {
    expect(decode(0x08, 0xfa, 0x00)).toStrictEqual({
      kind: 'target-power-changed',
      target: 250,
    });
  });

  it('reads Target Resistance Level Changed at a resolution of 0.1', () => {
    expect(decode(0x07, 75)).toStrictEqual({ kind: 'target-resistance-changed', level: 7.5 });
  });

  it('reads Reset', () => {
    expect(decode(0x01)).toStrictEqual({ kind: 'reset' });
  });

  it('reads the three session statuses a machine sends without being asked', () => {
    expect(decode(0x02, 0x01)).toStrictEqual({ kind: 'stopped-or-paused' });
    expect(decode(0x03)).toStrictEqual({ kind: 'stopped-by-safety-key' });
    expect(decode(0x04)).toStrictEqual({ kind: 'started-or-resumed' });
  });

  it('reads Indoor Bike Simulation Parameters Changed', () => {
    expect(decode(0x12)).toStrictEqual({ kind: 'simulation-parameters-changed' });
  });

  it('reports a status op code it does not model rather than failing the link', () => {
    expect(decode(0x14, 0x02)).toStrictEqual({ kind: 'other', opCode: 0x14 });
  });

  it('raises rather than reading past the end when a parameter is missing', () => {
    expect(() => decode(0x08)).toThrow(/new target power/);
  });

  it('rejects an empty notification', () => {
    expect(() => decode()).toThrow();
  });
});

// --- Control must be requested before anything is set ------------------------

describe('a setpoint before Request Control has succeeded', () => {
  it('is refused as an error and NOTHING is written to the control point', async () => {
    const trainer = control();

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);
    expect(machine.writes).toStrictEqual([]);
  });

  it('carries the control-not-held code, so a UI can say why', async () => {
    const trainer = control();

    await trainer.setTargetPower(watts(250)).catch((error: unknown) => {
      expect(isSensorError(error, 'control-not-held')).toBe(true);
    });
    expect.assertions(1);
  });

  it('refuses a simulation setpoint too, not only an ERG one', async () => {
    const trainer = control();

    await expect(trainer.setSimulationParameters({ grade: gradePercent(-4) })).rejects.toThrow(
      SensorError,
    );
    expect(machine.writes).toStrictEqual([]);
  });

  it('is permitted once Request Control has been answered with success', async () => {
    const trainer = control();

    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));

    expect(machine.writes.map((write) => [...write])).toStrictEqual([[0x00], [0x05, 0xfa, 0x00]]);
    expect(trainer.hasControl()).toBe(true);
  });

  it('enables indications on the control point before it writes anything', async () => {
    // 0x2AD9 is INDICATIONS, CCCD value 0x0002. A client that never configures
    // the descriptor gets an ATT error, or on some stacks silence.
    const trainer = control();

    await trainer.requestControl();

    expect(machine.indicationsEnabled).toBe(true);
  });

  it('does not claim control when the machine refuses the Request Control', async () => {
    machine.answer(FTMS_OP_CODE.requestControl, FTMS_RESULT_CODE.operationFailed);
    const trainer = control();

    await expect(trainer.requestControl()).rejects.toThrow(SensorError);
    expect(trainer.hasControl()).toBe(false);
  });
});

// --- Every write awaits its indication ---------------------------------------

describe('a control write awaits and correlates its indication', () => {
  it('surfaces a non-success result code as an error rather than swallowing it', async () => {
    machine.answer(FTMS_OP_CODE.setTargetPower, FTMS_RESULT_CODE.invalidParameter);
    const trainer = control();
    await trainer.requestControl();

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(/invalid-parameter/);
  });

  it('leaves the confirmed target untouched when the write was rejected', async () => {
    // FTMS §4.16.4: a procedure that returns a non-success result did not take
    // effect. The screen must not show a target the trainer refused.
    machine.answer(FTMS_OP_CODE.setTargetPower, FTMS_RESULT_CODE.operationFailed);
    const trainer = control();
    await trainer.requestControl();

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'none' });
  });

  it('records the confirmed target only after a success indication', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.setTargetPower(watts(250));

    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });
  });

  it('rejects an indication that answers a different op code than the one written', async () => {
    const trainer = control();
    await trainer.requestControl();
    // The machine answers Set Target Speed while Set Target Power is
    // outstanding. FTMS serialises procedures, so this cannot be a coincidence
    // — and a client that took it as its own answer would report an ERG target
    // the trainer never accepted.
    machine.answer(FTMS_OP_CODE.setTargetPower, FTMS_RESULT_CODE.success);
    const original = machine.channel.writeControlPoint.bind(machine.channel);
    vi.spyOn(machine.channel, 'writeControlPoint').mockImplementation((value) => {
      machine.indicate(Uint8Array.from([0x80, FTMS_OP_CODE.setTargetSpeed, 0x01]));
      return original(value);
    });

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(/answered op code/);
  });

  it('propagates an ATT error from the write itself, distinctly from a result code', async () => {
    const trainer = control();
    await trainer.requestControl();
    machine.refuseWrites(new Error('Procedure Already In Progress'));

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'none' });
  });

  it('serialises writes, so this client never provokes Procedure Already In Progress', async () => {
    const trainer = control();
    await trainer.requestControl();
    let inFlight = 0;
    let overlapped = false;
    const original = machine.channel.writeControlPoint.bind(machine.channel);
    vi.spyOn(machine.channel, 'writeControlPoint').mockImplementation(async (value) => {
      inFlight += 1;
      overlapped ||= inFlight > 1;
      await Promise.resolve();
      const result = await original(value);
      inFlight -= 1;
      return result;
    });

    await Promise.all([
      trainer.setTargetPower(watts(100)),
      trainer.setTargetPower(watts(150)),
      trainer.setTargetPower(watts(200)),
    ]);

    expect(overlapped).toBe(false);
    expect(machine.writes).toHaveLength(4);
  });

  it('keeps serialising after a procedure fails, rather than wedging the queue', async () => {
    const trainer = control();
    await trainer.requestControl();
    machine.answer(FTMS_OP_CODE.setTargetPower, FTMS_RESULT_CODE.operationFailed);

    await expect(trainer.setTargetPower(watts(100))).rejects.toThrow(SensorError);
    machine.answer(FTMS_OP_CODE.setTargetPower, FTMS_RESULT_CODE.success);
    await trainer.setTargetPower(watts(150));

    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 150 });
  });
});

describe('a procedure that is never answered', () => {
  it('times out rather than blocking every later setpoint for the ride', async () => {
    const fire: Array<() => void> = [];
    const trainer = control({
      scheduleTimeout: (_after, run) => {
        fire.push(run);
        return () => {
          fire.splice(fire.indexOf(run), 1);
        };
      },
    });
    await trainer.requestControl();
    machine.goSilent();

    const pending = trainer.setTargetPower(watts(250));
    await inFlight();
    expect(fire).toHaveLength(1);
    fire.forEach((run) => {
      run();
    });

    await expect(pending).rejects.toThrow(SensorError);
    await pending.catch((error: unknown) => {
      expect(isSensorError(error, 'control-timed-out')).toBe(true);
    });
  });

  it('times out a write the stack never settles, and the next setpoint goes through', async () => {
    // 2026-12-15: the timeout is armed before the write, so it bounds a GATT
    // write that never comes back as well as an answer that never comes.
    const fire: Array<() => void> = [];
    const trainer = control({
      scheduleTimeout: (_after, run) => {
        fire.push(run);
        return () => {
          fire.splice(fire.indexOf(run), 1);
        };
      },
    });
    await trainer.requestControl();
    const release = machine.hangWrites();

    const hung = trainer.setSimulationParameters({ grade: gradePercent(5) });
    await inFlight();
    expect(machine.writes).toHaveLength(2);
    expect(fire).toHaveLength(1);
    fire.splice(0).forEach((run) => {
      run();
    });

    await expect(hung).rejects.toSatisfy((error: unknown) =>
      isSensorError(error, 'control-timed-out'),
    );
    release();
    await trainer.setSimulationParameters({ grade: gradePercent(3) });
    expect(machine.writes).toHaveLength(3);
  });

  it('reports a channel that throws rather than rejecting as a refusal, and cancels the timer', async () => {
    const fire: Array<() => void> = [];
    let throwing = false;
    const trainer = createTrainerControl(
      {
        ...machine.channel,
        writeControlPoint: (value) => {
          if (throwing) throw new Error('the stack threw');
          return machine.channel.writeControlPoint(value);
        },
      },
      {
        powerRange: POWER_RANGE,
        scheduleTimeout: (_after, run) => {
          fire.push(run);
          return () => {
            fire.splice(fire.indexOf(run), 1);
          };
        },
      },
    );
    await trainer.requestControl();
    throwing = true;

    await expect(trainer.setSimulationParameters({ grade: gradePercent(5) })).rejects.toSatisfy(
      (error: unknown) => isSensorError(error, 'control-rejected'),
    );
    // No timer is left to fire a rejection nobody awaits.
    expect(fire).toHaveLength(0);
  });

  it('starts no write while the last one is open, even when its answer came first', async () => {
    // A stack may deliver the indication before the write's own promise
    // settles; the next procedure's GATT write must still wait for it.
    const releases: Array<() => void> = [];
    let holding = false;
    const trainer = createTrainerControl(
      {
        ...machine.channel,
        writeControlPoint: async (value) => {
          await machine.channel.writeControlPoint(value);
          if (holding) {
            await new Promise<void>((resolve) => {
              releases.push(resolve);
            });
          }
        },
      },
      { powerRange: POWER_RANGE, scheduleTimeout: () => () => undefined },
    );
    await trainer.requestControl();
    holding = true;

    const first = trainer.setSimulationParameters({ grade: gradePercent(2) });
    const second = trainer.setSimulationParameters({ grade: gradePercent(4) });
    await inFlight();
    // The first is answered, its write still open: the second has not begun.
    expect(machine.writes).toHaveLength(2);
    expect(releases).toHaveLength(1);

    holding = false;
    releases.splice(0).forEach((release) => {
      release();
    });
    await first;
    await second;
    expect(machine.writes).toHaveLength(3);
  });

  it('leaves the target UNKNOWN, because the machine may or may not have applied it', async () => {
    const fire: Array<() => void> = [];
    const trainer = control({
      scheduleTimeout: (_after, run) => {
        fire.push(run);
        return () => {
          fire.splice(fire.indexOf(run), 1);
        };
      },
    });
    await trainer.requestControl();
    machine.goSilent();

    const pending = trainer.setTargetPower(watts(250));
    await inFlight();
    fire.forEach((run) => {
      run();
    });
    await pending.catch(() => undefined);

    expect(trainer.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 250 });
  });

  it('arms the timeout at the documented interval', async () => {
    const armed: number[] = [];
    const trainer = control({
      scheduleTimeout: (after) => {
        armed.push(after);
        return () => undefined;
      },
    });

    await trainer.requestControl();

    expect(armed).toStrictEqual([CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS]);
  });

  it('arms a shorter deadline for one write when asked, and never a longer one', async () => {
    const armed: number[] = [];
    const trainer = control({
      scheduleTimeout: (after) => {
        armed.push(after);
        return () => undefined;
      },
    });
    await trainer.requestControl();

    await trainer.setTargetPower(watts(100), { answerWithinSeconds: seconds(1) });
    await trainer.setSimulationParameters(
      { grade: gradePercent(0) },
      { answerWithinSeconds: seconds(1) },
    );
    await trainer.setTargetPower(watts(110), { answerWithinSeconds: seconds(60) });
    // Nothing that is not a finite positive number shortens it.
    for (const bad of [Number.NaN, 0, -1]) {
      await trainer.setTargetPower(watts(120), { answerWithinSeconds: bad as Seconds });
    }

    expect(armed).toStrictEqual([
      CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
      1,
      1,
      CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
      CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
      CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
      CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
    ]);
  });

  it('cancels the timeout when the answer does arrive', async () => {
    const cancelled: number[] = [];
    const trainer = control({
      scheduleTimeout: (after) => () => {
        cancelled.push(after);
      },
    });

    await trainer.requestControl();

    expect(cancelled).toStrictEqual([CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS]);
  });
});

// --- Losing control ----------------------------------------------------------

describe('losing control', () => {
  it('detects Fitness Machine Status 0xFF and stops claiming control', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));

    machine.status(Uint8Array.from([0xff]));

    expect(trainer.hasControl()).toBe(false);
  });

  it('forgets the confirmed target, because whoever took control may change it', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));

    machine.status(Uint8Array.from([0xff]));

    expect(trainer.targetPower()).toStrictEqual({ kind: 'none' });
  });

  it('tells a listener, with the reason', async () => {
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();

    machine.status(Uint8Array.from([0xff]));

    expect(reasons).toStrictEqual(['permission-lost']);
  });

  it('refuses a setpoint written during the gap, and does NOT report it as applied', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    machine.status(Uint8Array.from([0xff]));
    const writesBefore = machine.writes.length;

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);

    expect(machine.writes).toHaveLength(writesBefore);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'none' });
  });

  it('re-requests control on the next setpoint, and the setpoint then goes through', async () => {
    const trainer = control();
    await trainer.requestControl();
    machine.status(Uint8Array.from([0xff]));
    await Promise.resolve();

    await trainer.setTargetPower(watts(250));

    expect(machine.writes.map((write) => write[0])).toStrictEqual([
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.setTargetPower,
    ]);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });
  });

  it('asks a reacquire function on every 0xFF, and requests nothing while it says no — #721', async () => {
    let may = false;
    const trainer = control({ reacquireControl: () => may });
    await trainer.requestControl();

    machine.status(Uint8Array.from([0xff]));
    await Promise.resolve();
    expect(trainer.hasControl()).toBe(false);
    expect(machine.writes.map((write) => write[0])).toStrictEqual([FTMS_OP_CODE.requestControl]);

    // Held back is not deferred: nothing is asked for when the answer changes.
    may = true;
    await Promise.resolve();
    expect(machine.writes).toHaveLength(1);

    // The next 0xFF asks again, and now it is answered yes.
    await trainer.requestControl();
    machine.status(Uint8Array.from([0xff]));
    await Promise.resolve();
    expect(machine.writes.map((write) => write[0])).toStrictEqual([
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.requestControl,
    ]);
  });

  it('treats a Control Not Permitted result as a loss too, not only the 0xFF status', async () => {
    // The routine case on a phone that reconnected: no status notification
    // arrives, the trainer simply answers 0x05. A client that only watched the
    // status characteristic would keep believing it had control.
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();
    machine.answer(FTMS_OP_CODE.setTargetPower, FTMS_RESULT_CODE.controlNotPermitted);

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);

    expect(trainer.hasControl()).toBe(false);
    expect(reasons).toStrictEqual(['permission-lost']);
  });

  it.each<{
    readonly write: string;
    readonly opCode: number;
    readonly send: (trainer: TrainerControl) => Promise<unknown>;
  }>([
    {
      write: 'a target',
      opCode: FTMS_OP_CODE.setTargetPower,
      send: (trainer) => trainer.setTargetPower(watts(100)),
    },
    { write: 'a Stop', opCode: FTMS_OP_CODE.stopOrPause, send: (trainer) => trainer.stop() },
    { write: 'a release', opCode: FTMS_OP_CODE.stopOrPause, send: (trainer) => trainer.letGo() },
    {
      write: 'a Request Control',
      opCode: FTMS_OP_CODE.requestControl,
      send: (trainer) => trainer.requestControl(),
    },
  ])(
    'vouches for the held target no more once $write is answered Control Not Permitted',
    async ({ opCode, send }) => {
      const trainer = control({ reacquireControl: false });
      const atTheLoss: unknown[] = [];
      trainer.onControlLost(() => atTheLoss.push(trainer.targetPower()));
      await trainer.requestControl();
      await trainer.setTargetPower(watts(250));
      expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });
      machine.answer(opCode, FTMS_RESULT_CODE.controlNotPermitted);

      await expect(send(trainer)).rejects.toThrow(SensorError);
      // The 250 W it last held, never the 100 W that was refused.
      const unknown = { kind: 'unknown', attempted: 250 };
      expect(atTheLoss).toStrictEqual([unknown]);

      // Being granted control again says nothing of what the machine holds…
      machine.answer(opCode, FTMS_RESULT_CODE.success);
      await trainer.requestControl();
      expect(trainer.targetPower()).toStrictEqual(unknown);
      // …and the next answer to a target does.
      await trainer.setTargetPower(watts(120));
      expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 120 });
    },
  );

  it('knows of no target after Control Not Permitted when it never had one', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    machine.answer(FTMS_OP_CODE.setTargetPower, FTMS_RESULT_CODE.controlNotPermitted);

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'none' });
  });

  it('gives up its OWN control on a successful Reset — FTMS §4.16.2.1', async () => {
    // The trap a workout player falls into: reset between intervals, keep
    // sending targets, and every one of them is silently ignored.
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();

    await trainer.reset();

    expect(trainer.hasControl()).toBe(false);
    expect(reasons).toStrictEqual(['reset']);
  });

  it('does not silently re-acquire control after a Reset, which would defeat the reset', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.reset();
    await Promise.resolve();

    expect(machine.writes.map((write) => write[0])).toStrictEqual([
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.reset,
    ]);
  });
});

describe('the link dropping mid-ERG', () => {
  it('drops the control claim, because control does not survive a connection', async () => {
    const reasons: ControlLossReason[] = [];
    const trainer = control();
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));

    trainer.linkLost();

    expect(trainer.hasControl()).toBe(false);
    expect(reasons).toStrictEqual(['link-lost']);
  });

  it('reports the target as UNKNOWN, not as still applied', async () => {
    // The rider is pushing against whatever the trainer last accepted and this
    // client can no longer change it. Reporting the last confirmed target as
    // current would tell a UI everything is fine.
    const trainer = control();
    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));

    trainer.linkLost();

    expect(trainer.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 250 });
  });

  it('rejects the procedure that was in flight rather than leaving it pending for ever', async () => {
    const trainer = control();
    await trainer.requestControl();
    machine.goSilent();

    const pending = trainer.setTargetPower(watts(250));
    await inFlight();
    expect(machine.writes).toHaveLength(2);
    trainer.linkLost();

    await expect(pending).rejects.toThrow(SensorError);
    await pending.catch((error: unknown) => {
      expect(isSensorError(error, 'not-connected')).toBe(true);
    });
  });

  // 2026-12-15: a link that drops, or a client closed, while the GATT write
  // itself is still open. The drop cancels the procedure timeout, so it is the
  // answer's rejection that has to end the wait on the write.
  describe('while the GATT write itself is still open', () => {
    /** A channel whose next write is held open until `settle` is called. */
    function openWriteMachine() {
      let hold: { settle?: (outcome: 'resolve' | 'reject') => void } | undefined;
      const trainer = createTrainerControl(
        {
          ...machine.channel,
          writeControlPoint: (value) => {
            if (hold === undefined) return machine.channel.writeControlPoint(value);
            const holding = hold;
            return new Promise<void>((resolve, reject) => {
              holding.settle = (outcome) => {
                if (outcome === 'resolve') resolve();
                else reject(new Error('the link went while the write was open'));
              };
            });
          },
        },
        { powerRange: POWER_RANGE, scheduleTimeout: () => () => undefined },
      );
      return {
        trainer,
        holdNextWrite: () => {
          hold = {};
          return {
            settle: (outcome: 'resolve' | 'reject') => {
              hold?.settle?.(outcome);
            },
            release: () => {
              hold = undefined;
            },
          };
        },
      };
    }

    it.each([
      ['the write rejects after the drop', 'reject'],
      ['the write never settles after the drop', 'never'],
    ] as const)('%s: the procedure ends and the next call goes through', async (_name, then) => {
      const open = openWriteMachine();
      await open.trainer.requestControl();
      const held = open.holdNextWrite();
      const pending = open.trainer.setSimulationParameters({ grade: gradePercent(4) });
      await inFlight();

      open.trainer.linkLost();
      // A stack reports the failed write after the drop, not with it.
      await inFlight();
      if (then === 'reject') held.settle('reject');
      held.release();

      await expect(pending).rejects.toSatisfy((error: unknown) =>
        isSensorError(error, 'not-connected'),
      );
      open.trainer.linkRestored();
      await open.trainer.requestControl();
      await open.trainer.setSimulationParameters({ grade: gradePercent(2) });
      // Vitest fails the run on a rejection nothing handled.
      await inFlight();
    });

    /** A channel whose next write is answered at once, then held open for good. */
    function answeredButOpenMachine() {
      let holding = false;
      const trainer = createTrainerControl(
        {
          ...machine.channel,
          writeControlPoint: async (value) => {
            await machine.channel.writeControlPoint(value);
            if (holding) {
              holding = false;
              await new Promise<void>(() => undefined);
            }
          },
        },
        { powerRange: POWER_RANGE, scheduleTimeout: () => () => undefined },
      );
      return {
        trainer,
        holdNextWrite: () => {
          holding = true;
        },
      };
    }

    it('answered, then the write never settles and the link drops: the procedure ends and the next call goes through', async () => {
      const open = answeredButOpenMachine();
      await open.trainer.requestControl();
      open.holdNextWrite();
      const pending = open.trainer.setSimulationParameters({ grade: gradePercent(4) });
      await inFlight();
      expect(machine.writes).toHaveLength(2);

      open.trainer.linkLost();

      await expect(pending).rejects.toSatisfy((error: unknown) =>
        isSensorError(error, 'not-connected'),
      );
      open.trainer.linkRestored();
      await open.trainer.requestControl();
      await open.trainer.setSimulationParameters({ grade: gradePercent(2) });
      expect(machine.writes).toHaveLength(4);
      // Vitest fails the run on a rejection nothing handled.
      await inFlight();
    });

    it('answered, then the write never settles and the client closes: the procedure ends', async () => {
      const open = answeredButOpenMachine();
      await open.trainer.requestControl();
      open.holdNextWrite();
      const pending = open.trainer.setSimulationParameters({ grade: gradePercent(4) });
      await inFlight();

      open.trainer.close();

      await expect(pending).rejects.toSatisfy((error: unknown) =>
        isSensorError(error, 'not-connected'),
      );
      // Vitest fails the run on a rejection nothing handled.
      await inFlight();
    });

    it('the write never settles after close: the procedure ends', async () => {
      const open = openWriteMachine();
      await open.trainer.requestControl();
      open.holdNextWrite();
      const pending = open.trainer.setSimulationParameters({ grade: gradePercent(4) });
      await inFlight();

      open.trainer.close();

      await expect(pending).rejects.toSatisfy((error: unknown) =>
        isSensorError(error, 'not-connected'),
      );
      // Vitest fails the run on a rejection nothing handled.
      await inFlight();
    });
  });

  it('refuses every later setpoint until control is requested again', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    trainer.linkLost();
    trainer.linkRestored();

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);
  });

  // ⚠️ This test used to be called "lets a deliberate Stop end the resistance
  // before a rider unclips". It asserts the octets and this client's own
  // belief, and says nothing about the resistance: on the trainer #372 was
  // measured on, a Stop released neither a grade nor an ERG target. The
  // release is `letGo()`, tested under its own heading below.
  // ⚠️ And until PR #444's review it was called "… and forgets its own
  // target", asserting `none`. The measured trainer kept holding the target
  // through an acknowledged Stop, so `none` was this client claiming something
  // the machine had not done.
  it('sends Stop as 0x08 0x01 and no longer vouches for its target — which is not a release (#372)', async () => {
    const trainer = control();
    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));

    await trainer.stop();

    expect([...(machine.writes.at(-1) ?? [])]).toStrictEqual([0x08, 0x01]);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 250 });
  });

  it('refuses to write at all until the transport says a new link is up', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    trainer.linkLost();

    await trainer.requestControl().catch((error: unknown) => {
      expect(isSensorError(error, 'not-connected')).toBe(true);
    });
    expect.assertions(1);
  });

  it('re-enables indications after a reconnection, because the CCCD is per-connection', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    trainer.linkLost();
    machine.indicationsEnabled = false;
    trainer.linkRestored();

    await trainer.requestControl();

    expect(machine.indicationsEnabled).toBe(true);
  });

  it('abandons a procedure whose CCCD write was still in flight when the link went', async () => {
    // `linkLost()` clears `indicationsEnabled` — but the enable that was in
    // flight sets it back to true when it resolves, and the CCCD does not
    // survive a connection. A client that believed it did would write to an
    // unconfigured descriptor for the rest of the ride.
    const trainer = control({ reacquireControl: false });
    const release = machine.holdIndicationEnable();

    const first = trainer.requestControl();
    await inFlight();

    trainer.linkLost();
    release();

    expect(await settles(first)).toBe(true);
    await expect(first).rejects.toThrow(SensorError);
    expect(trainer.hasControl()).toBe(false);

    machine.indicationsEnabled = false;
    trainer.linkRestored();
    await trainer.requestControl();

    expect(machine.indicationsEnabled).toBe(true);
  });

  it('does not restore control just because a link came back', async () => {
    const trainer = control({ reacquireControl: false });
    await trainer.requestControl();
    trainer.linkLost();

    trainer.linkRestored();

    expect(trainer.hasControl()).toBe(false);
  });
});

// --- The bounds on a setpoint written to a machine that resists a person -----

describe('the ERG target is bounded by the range read FROM THE DEVICE', () => {
  it('rejects a target above the device maximum without writing it', async () => {
    const trainer = control();
    await trainer.requestControl();
    const writes = machine.writes.length;

    await expect(trainer.setTargetPower(watts(1500))).rejects.toThrow(/1000/);
    expect(machine.writes).toHaveLength(writes);
  });

  it('carries the control-out-of-range code', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.setTargetPower(watts(1500)).catch((error: unknown) => {
      expect(isSensorError(error, 'control-out-of-range')).toBe(true);
    });
    expect.assertions(1);
  });

  it('rejects a target below the device minimum', async () => {
    const range = decodeSupportedPowerRange(createPayloadWriter().i16(50).i16(1000).u16(5).view());
    const trainer = control({ powerRange: range });
    await trainer.requestControl();

    await expect(trainer.setTargetPower(watts(20))).rejects.toThrow(SensorError);
  });

  it('accepts a target of zero when the device says zero is in range', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.setTargetPower(watts(0));

    expect([...(machine.writes.at(-1) ?? [])]).toStrictEqual([0x05, 0x00, 0x00]);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 0 });
  });

  it('uses the device range and not a hard-coded one — a narrower device narrows the client', async () => {
    const narrow = decodeSupportedPowerRange(createPayloadWriter().i16(0).i16(400).u16(1).view());
    const trainer = control({ powerRange: narrow });
    await trainer.requestControl();

    await expect(trainer.setTargetPower(watts(500))).rejects.toThrow(/400/);
    await trainer.setTargetPower(watts(400));

    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 400 });
  });

  it('quantises the target to the minimum increment the device reported', async () => {
    const trainer = control();
    await trainer.requestControl();

    const written = await trainer.setTargetPower(watts(252));

    expect(written).toBe(250);
    expect([...(machine.writes.at(-1) ?? [])]).toStrictEqual([0x05, 0xfa, 0x00]);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });
  });

  it('quantises from the device minimum, not from zero', async () => {
    const offset = decodeSupportedPowerRange(
      createPayloadWriter().i16(30).i16(1000).u16(25).view(),
    );
    const trainer = control({ powerRange: offset });
    await trainer.requestControl();

    // The grid is 30, 55, 80, … so 100 quantises to 105, not to 100.
    expect(await trainer.setTargetPower(watts(100))).toBe(105);
  });

  it('never quantises UP past the device maximum', async () => {
    const odd = decodeSupportedPowerRange(createPayloadWriter().i16(0).i16(998).u16(25).view());
    const trainer = control({ powerRange: odd });
    await trainer.requestControl();

    expect(await trainer.setTargetPower(watts(996))).toBe(975);
  });

  it('refuses a target above this client own ceiling even if a range somehow allows it', async () => {
    // Defence in depth: `decodeSupportedPowerRange` already refuses to accept a
    // range this wide from a device. This is the check that still holds if a
    // range reaches the client another way.
    const trainer = control({
      powerRange: { minimum: watts(0), maximum: watts(5000), increment: watts(1) },
    });
    await trainer.requestControl();
    const writes = machine.writes.length;

    await expect(trainer.setTargetPower(watts(4000))).rejects.toThrow(SensorError);
    expect(machine.writes).toHaveLength(writes);
  });
});

describe('the resistance setpoint', () => {
  it('refuses to set a level at all when the device range was never read', async () => {
    const trainer = control();
    await trainer.requestControl();

    await expect(trainer.setTargetResistance(resistanceLevel(5))).rejects.toThrow(SensorError);
    expect(machine.writes.map((write) => write[0])).toStrictEqual([FTMS_OP_CODE.requestControl]);
  });

  it('writes a level inside the device range, quantised to its increment', async () => {
    const trainer = control({ resistanceRange: RESISTANCE_RANGE });
    await trainer.requestControl();

    const written = await trainer.setTargetResistance(resistanceLevel(7.4));

    expect(written).toBeCloseTo(7.5, 10);
    expect([...(machine.writes.at(-1) ?? [])]).toStrictEqual([0x04, 75]);
  });

  it('rejects a level outside the device range, at either end', async () => {
    const trainer = control({ resistanceRange: RESISTANCE_RANGE });
    await trainer.requestControl();

    await expect(trainer.setTargetResistance(resistanceLevel(25))).rejects.toThrow(SensorError);
    await expect(trainer.setTargetResistance(resistanceLevel(0.5))).rejects.toThrow(/1\.\.20/);
  });

  it('refuses on a machine whose Target Setting bit 2 is clear', async () => {
    const features = decodeFitnessMachineFeature(
      createPayloadWriter()
        .u32(0)
        .u32(1 << 3)
        .view(),
    );
    const trainer = control({ resistanceRange: RESISTANCE_RANGE, features });
    await trainer.requestControl();

    await trainer.setTargetResistance(resistanceLevel(5)).catch((error: unknown) => {
      expect(isSensorError(error, 'capability-unsupported')).toBe(true);
    });
    expect.assertions(1);
  });

  it('rejects a level the uint8 parameter cannot carry, rather than truncating it', async () => {
    // FTMS 1.0 is internally inconsistent here: the Supported Resistance Level
    // Range is a sint16 at 0.1 (so up to 3 276.7) while the Set Target
    // Resistance Level parameter is a UINT8 at 0.1 (so up to 25.5). A device
    // advertising a maximum of 32 has a range this procedure cannot address,
    // and truncating the octet would set 6.4 where 32 was asked for.
    const wide = {
      minimum: resistanceLevel(0),
      maximum: resistanceLevel(32),
      increment: resistanceLevel(0.1),
    };
    const trainer = control({ resistanceRange: wide });
    await trainer.requestControl();

    await expect(trainer.setTargetResistance(resistanceLevel(30))).rejects.toThrow(
      new RegExp(String(MAX_ENCODABLE_RESISTANCE_LEVEL)),
    );
  });

  it('quantises DOWN when the device grid would round a legal level past the uint8 ceiling', async () => {
    // A grid that does not land on its own maximum: 0.6 in steps of 25 gives
    // 0.6, 25.6, 50.6 … so 25.5 — a level both the device range and the wire
    // field admit — rounds UP to 25.6, which the uint8 parameter cannot carry.
    // The step below it is the setpoint, and it is the safe direction: less
    // resistance than was asked for, reported back as what was set.
    const offGrid = {
      minimum: resistanceLevel(0.6),
      maximum: resistanceLevel(30),
      increment: resistanceLevel(25),
    };
    const trainer = control({ resistanceRange: offGrid });
    await trainer.requestControl();

    const written = await trainer.setTargetResistance(
      resistanceLevel(MAX_ENCODABLE_RESISTANCE_LEVEL),
    );

    expect(written).toBeCloseTo(0.6, 10);
    expect([...(machine.writes.at(-1) ?? [])]).toStrictEqual([0x04, 6]);
  });
});

describe('the simulation gradient', () => {
  it('sets a positive gradient and confirms it', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.setSimulationParameters({ grade: gradePercent(6.2) });

    expect([...(machine.writes.at(-1) ?? [])]).toStrictEqual([
      0x11, 0x00, 0x00, 0x6c, 0x02, 40, 51,
    ]);
  });

  it('sets a negative gradient with the sign intact', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.setSimulationParameters({ grade: gradePercent(-6.2) });

    const written = machine.writes.at(-1) ?? new Uint8Array();
    const view = new DataView(written.buffer, written.byteOffset, written.byteLength);

    expect(view.getInt16(3, true)).toBe(-620);
  });

  // #722's review: a gradient takes the machine out of ERG, so a CONFIRMED ERG
  // target must not survive it — `ride/controller.ts` §`mustWaitForForget`
  // reads a write below a confirmed target as an ease.
  it('no longer vouches for a confirmed ERG target once a gradient is sent', async () => {
    const trainer = control();
    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });

    await trainer.setSimulationParameters({ grade: gradePercent(2) });

    expect(trainer.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 250 });
  });

  it('nor once a gradient is only ATTEMPTED — refused by the machine, or never answered', async () => {
    const refused = control();
    await refused.requestControl();
    await refused.setTargetPower(watts(250));
    machine.answer(
      FTMS_OP_CODE.setIndoorBikeSimulationParameters,
      FTMS_RESULT_CODE.operationFailed,
    );
    await expect(refused.setSimulationParameters({ grade: gradePercent(2) })).rejects.toThrow(
      SensorError,
    );
    expect(refused.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 250 });

    machine = scriptedMachine();
    const fire: Array<() => void> = [];
    const silent = control({
      scheduleTimeout: (_after, run) => {
        fire.push(run);
        return () => {
          fire.splice(fire.indexOf(run), 1);
        };
      },
    });
    await silent.requestControl();
    await silent.setTargetPower(watts(250));
    machine.goSilent();
    const pending = silent.setSimulationParameters({ grade: gradePercent(2) });
    await inFlight();
    fire.forEach((run) => {
      run();
    });
    await pending.catch(() => undefined);
    expect(silent.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 250 });
  });

  it('leaves no target as no target: a gradient invents none', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.setSimulationParameters({ grade: gradePercent(2) });

    expect(trainer.targetPower()).toStrictEqual({ kind: 'none' });
  });

  it('refuses a gradient no road has, rather than writing it to a brake', async () => {
    const trainer = control();
    await trainer.requestControl();
    const writes = machine.writes.length;

    await expect(
      trainer.setSimulationParameters({ grade: gradePercent(MAX_PLAUSIBLE_GRADE_PERCENT + 1) }),
    ).rejects.toThrow(SensorError);
    await expect(
      trainer.setSimulationParameters({ grade: gradePercent(-MAX_PLAUSIBLE_GRADE_PERCENT - 1) }),
    ).rejects.toThrow(SensorError);
    // 2026-12-15: 25 %, the course ceiling, so 30 % — under the old 40 % — is refused too.
    expect(MAX_PLAUSIBLE_GRADE_PERCENT).toBe(25);
    await expect(trainer.setSimulationParameters({ grade: gradePercent(30) })).rejects.toThrow(
      SensorError,
    );
    expect(machine.writes).toHaveLength(writes);
  });

  it('refuses coefficients the uint8 parameters cannot carry', async () => {
    const trainer = control();
    await trainer.requestControl();

    await expect(
      trainer.setSimulationParameters({
        grade: gradePercent(0),
        rollingResistanceCoefficient: 0.5,
      }),
    ).rejects.toThrow(SensorError);
    await expect(
      trainer.setSimulationParameters({ grade: gradePercent(0), windResistanceCoefficient: 9 }),
    ).rejects.toThrow(SensorError);
  });
});

// --- Gating on the Feature characteristic ------------------------------------

describe('gating on the Feature characteristic, when one was read', () => {
  const featuresWith = (targetBits: number) =>
    decodeFitnessMachineFeature(createPayloadWriter().u32(0).u32(targetBits).view());

  it('refuses ERG on a machine whose Target Setting bit 3 is clear', async () => {
    const trainer = control({ features: featuresWith(1 << 13) });
    await trainer.requestControl();

    await trainer.setTargetPower(watts(250)).catch((error: unknown) => {
      expect(isSensorError(error, 'capability-unsupported')).toBe(true);
    });
    expect.assertions(1);
  });

  it('refuses simulation mode on a machine whose Target Setting bit 13 is clear', async () => {
    const trainer = control({ features: featuresWith(1 << 3) });
    await trainer.requestControl();

    await expect(trainer.setSimulationParameters({ grade: gradePercent(4) })).rejects.toThrow(
      SensorError,
    );
  });

  it('permits both when both bits are set', async () => {
    const trainer = control({ features: featuresWith((1 << 3) | (1 << 13)) });
    await trainer.requestControl();

    await trainer.setTargetPower(watts(250));
    await trainer.setSimulationParameters({ grade: gradePercent(4) });

    expect(machine.writes).toHaveLength(3);
  });
});

// --- The guarantees this client makes at COMPILE time ------------------------

describe('a setpoint is labelled, or it is not a setpoint', () => {
  /**
   * Each `// @ts-expect-error` is the assertion. If the line ever compiles,
   * TypeScript reports `TS2578: Unused '@ts-expect-error' directive`,
   * `pnpm run typecheck` fails and CI fails with it — this file is inside both
   * of `packages/sensors`' programs.
   *
   * The runtime `expect` is deliberately not the assertion: it pins the fact
   * that the rejected line would have produced a plausible wrong value, which
   * is what makes the compile error worth having. An ERG target of 250 W and a
   * brake level of 250 are the same literal and only one of them is a setpoint
   * any trainer should be given.
   */
  it('does not accept a bare number as an ERG target', async () => {
    const trainer = control();
    await trainer.requestControl();

    // @ts-expect-error 250 what? Watts — and the value reaches a brake a person is pushing against
    await expect(trainer.setTargetPower(250)).resolves.toBe(250);
  });

  it('does not accept a resistance level where an ERG target belongs', async () => {
    const trainer = control({ resistanceRange: RESISTANCE_RANGE });
    await trainer.requestControl();

    // @ts-expect-error a unitless brake level is not a power, however alike the numbers look
    await expect(trainer.setTargetPower(resistanceLevel(15))).resolves.toBe(15);
  });

  it('does not accept watts where a resistance level belongs', async () => {
    const trainer = control({ resistanceRange: RESISTANCE_RANGE });
    await trainer.requestControl();

    // @ts-expect-error a power is not a brake level
    await expect(trainer.setTargetResistance(watts(15))).resolves.toBe(15);
  });

  it('does not accept a bare number as a gradient', async () => {
    const trainer = control();
    await trainer.requestControl();

    await expect(
      // @ts-expect-error a gradient is signed and labelled; an unlabelled -8 could be anything
      trainer.setSimulationParameters({ grade: -8 }),
    ).resolves.toBeUndefined();
  });
});

describe('an unreadable notification from the machine', () => {
  it('costs one procedure and does not throw out of the handler', async () => {
    // A decoder that threw here would throw into the browser's event dispatch,
    // where nothing can catch it. The indication is dropped instead.
    const trainer = control();
    await trainer.requestControl();

    expect(() => {
      machine.indicate(Uint8Array.from([0x99]));
    }).not.toThrow();
    expect(trainer.hasControl()).toBe(true);
  });

  it('drops an unreadable status without moving the control state', async () => {
    const trainer = control();
    await trainer.requestControl();

    expect(() => {
      machine.status(new Uint8Array());
    }).not.toThrow();
    expect(trainer.hasControl()).toBe(true);
  });

  it('drops an indication that arrives with no procedure outstanding', async () => {
    const trainer = control();
    await trainer.requestControl();

    machine.indicate(Uint8Array.from([0x80, FTMS_OP_CODE.setTargetPower, 0x01]));

    // The next setpoint must correlate against its OWN answer, not against the
    // one that arrived out of turn.
    await trainer.setTargetPower(watts(250));
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });
  });
});

describe('starting and stopping a session', () => {
  it('writes Start or Resume', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.start();

    expect([...(machine.writes.at(-1) ?? [])]).toStrictEqual([0x07]);
  });

  it('refuses to start without control', async () => {
    await expect(control().start()).rejects.toThrow(SensorError);
  });
});

describe('a listener can stop listening', () => {
  it('hears nothing after it unsubscribes', async () => {
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    const stop = trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();

    stop();
    stop(); // idempotent, as `Unsubscribe` promises
    machine.status(Uint8Array.from([0xff]));

    expect(reasons).toStrictEqual([]);
    expect(trainer.hasControl()).toBe(false);
  });
});

describe('the simulation parameters this client refuses to write', () => {
  it('refuses a wind speed far beyond any the sint16 field can carry', async () => {
    const trainer = control();
    await trainer.requestControl();
    const writes = machine.writes.length;

    await expect(
      trainer.setSimulationParameters({
        grade: gradePercent(0),
        windSpeed: metresPerSecond(100),
      }),
    ).rejects.toThrow(/wind speed/);
    expect(machine.writes).toHaveLength(writes);
  });

  it('refuses a negative coefficient', async () => {
    const trainer = control();
    await trainer.requestControl();

    await expect(
      trainer.setSimulationParameters({
        grade: gradePercent(0),
        rollingResistanceCoefficient: -0.001,
      }),
    ).rejects.toThrow(SensorError);
    await expect(
      trainer.setSimulationParameters({ grade: gradePercent(0), windResistanceCoefficient: -1 }),
    ).rejects.toThrow(SensorError);
  });

  // #4281: `x > max` is false for NaN, so each bound used to let NaN through to
  // the encoder, which wrote it as 0 — a Cw of 0 is no air resistance at all.
  // The domain constructors refuse NaN, so the casts stand for a caller that
  // reached here without one. A confirmed ERG target is the witness that the
  // CLIENT refused it: the encoder's own refusal comes after the target was
  // already given up, so without the client's check the target reads `unknown`.
  const notFinite: readonly (readonly [string, (value: number) => SimulationParameters])[] = [
    ['grade', (value) => ({ grade: value as GradePercent })],
    ['windSpeed', (value) => ({ grade: gradePercent(0), windSpeed: value as MetresPerSecond })],
    [
      'rollingResistanceCoefficient',
      (value) => ({ grade: gradePercent(0), rollingResistanceCoefficient: value }),
    ],
    [
      'windResistanceCoefficient',
      (value) => ({ grade: gradePercent(0), windResistanceCoefficient: value }),
    ],
  ];

  it.each(notFinite)('refuses a non-finite %s before it gives up the ERG target', async (_, of) => {
    const trainer = control();
    await trainer.requestControl();
    await trainer.setTargetPower(watts(250));
    const writes = machine.writes.length;

    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const refusal = await trainer.setSimulationParameters(of(value)).catch((e: unknown) => e);
      expect(isSensorError(refusal, 'control-out-of-range')).toBe(true);
    }
    expect(machine.writes).toHaveLength(writes);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });
  });

  it('simulates a gale and refuses a wind beyond it, in either direction', async () => {
    const trainer = control();
    await trainer.requestControl();

    await trainer.setSimulationParameters({
      grade: gradePercent(0),
      windSpeed: metresPerSecond(20),
    });
    const written = machine.writes.at(-1) ?? new Uint8Array();
    expect(new DataView(written.buffer, written.byteOffset).getInt16(1, true)).toBe(20_000);

    const writes = machine.writes.length;
    // #4297: just past the bound, so a bound raised to 20.4 m/s goes red.
    for (const wind of [20.001, -20.001]) {
      const refusal = await trainer
        .setSimulationParameters({ grade: gradePercent(0), windSpeed: wind as MetresPerSecond })
        .catch((e: unknown) => e);
      expect(isSensorError(refusal, 'control-out-of-range')).toBe(true);
    }
    expect(machine.writes).toHaveLength(writes);
  });
});

describe('the encoder refuses a value that is not a number, rather than writing 0 (#4281)', () => {
  const requests: readonly (readonly [string, ControlRequest])[] = [
    ['a target power', { opCode: 'set-target-power', target: Number.NaN as Watts }],
    [
      'a target resistance level',
      { opCode: 'set-target-resistance', level: Number.NaN as ResistanceLevel },
    ],
    [
      'a gradient',
      { opCode: 'set-simulation-parameters', parameters: { grade: Number.NaN as GradePercent } },
    ],
    [
      'a wind speed',
      {
        opCode: 'set-simulation-parameters',
        parameters: { grade: gradePercent(0), windSpeed: Number.NaN as MetresPerSecond },
      },
    ],
    [
      'a rolling resistance coefficient',
      {
        opCode: 'set-simulation-parameters',
        parameters: { grade: gradePercent(0), rollingResistanceCoefficient: Number.NaN },
      },
    ],
    [
      'a wind resistance coefficient',
      {
        opCode: 'set-simulation-parameters',
        parameters: { grade: gradePercent(0), windResistanceCoefficient: Number.POSITIVE_INFINITY },
      },
    ],
  ];

  it.each(requests)('refuses %s', (what, request) => {
    let refusal: unknown;
    try {
      encodeControlRequest(request);
    } catch (error) {
      refusal = error;
    }
    expect(isSensorError(refusal, 'control-out-of-range')).toBe(true);
    expect(refusal).toHaveProperty('message', expect.stringContaining(`${what} of`));
  });
});

describe('closing the client', () => {
  it('unsubscribes, so a status arriving after close reaches no listener', async () => {
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();

    trainer.close();
    machine.status(Uint8Array.from([0xff]));

    expect(reasons).toStrictEqual([]);
  });

  it('refuses further setpoints', async () => {
    const trainer = control();
    await trainer.requestControl();

    trainer.close();

    await expect(trainer.setTargetPower(watts(250))).rejects.toThrow(SensorError);
  });

  it('rejects the procedure that was in flight rather than leaving it pending for ever', async () => {
    // `close()` unsubscribes from the indication, so the answer this procedure
    // is waiting on can no longer arrive by any route. With no `scheduleTimeout`
    // — the default — nothing else will ever settle it either.
    const trainer = control();
    await trainer.requestControl();
    machine.goSilent();

    const pending = trainer.setTargetPower(watts(250));
    await inFlight();
    expect(machine.writes).toHaveLength(2);

    trainer.close();

    expect(await settles(pending)).toBe(true);
    await expect(pending).rejects.toThrow(SensorError);
    await pending.catch((error: unknown) => {
      expect(isSensorError(error, 'not-connected')).toBe(true);
    });
  });

  it('does not wedge the queue behind the procedure it orphaned', async () => {
    // Every call is chained off the one in flight, so a single procedure that
    // never settles takes every later call with it — the setpoint after this
    // one would hang rather than being refused.
    const trainer = control();
    await trainer.requestControl();
    machine.goSilent();

    const orphaned = trainer.setTargetPower(watts(250));
    await inFlight();
    trainer.close();
    await settles(orphaned);

    expect(await settles(trainer.setTargetPower(watts(200)))).toBe(true);
  });

  it('refuses a procedure whose CCCD write was still in flight when it closed', async () => {
    // The teardown lands on the one await that happens BEFORE the indication
    // waiter is armed, so there is no `pending` for `close()` to reject. A
    // procedure that arms itself after that point waits on a listener that has
    // already been unsubscribed.
    const trainer = control();
    const release = machine.holdIndicationEnable();

    const first = trainer.requestControl();
    await inFlight();
    expect(machine.writes).toHaveLength(0);

    trainer.close();
    release();

    expect(await settles(first)).toBe(true);
    await expect(first).rejects.toThrow(SensorError);
    // And nothing reached the control point of a client that had been closed.
    expect(machine.writes).toHaveLength(0);
  });

  it('cancels the outstanding timeout, leaving no timer armed on a closed client', async () => {
    const cancelled: number[] = [];
    const trainer = control({
      scheduleTimeout: (after) => () => {
        cancelled.push(after);
      },
    });
    await trainer.requestControl();
    machine.goSilent();

    const pending = trainer.setTargetPower(watts(250));
    await inFlight();
    expect(cancelled).toStrictEqual([CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS]);

    trainer.close();
    await settles(pending);

    expect(cancelled).toStrictEqual([
      CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
      CONTROL_POINT_PROCEDURE_TIMEOUT_SECONDS,
    ]);
  });
});

// --- Letting the trainer go — #372 ------------------------------------------

describe('releasing the trainer at the end of a ride — #372', () => {
  // ⚠️ This block asserted a Reset until #442 was re-scoped, and a reviewer who
  // remembers `{ kind: 'reset' }` here is reading the old file. On the owner's
  // trainer a Reset was acknowledged and the ERG target stayed applied, exactly
  // as after a Stop — and the Reset revoked control as well. So what is asserted
  // is what reaches the wire, read off the machine's own record of its writes,
  // and nothing here says the trainer let go.

  it('sends 0x08 Stop — and never a 0x01 Reset', async () => {
    const trainer = control();
    await trainer.requestControl();
    await trainer.setTargetPower(watts(200));
    const before = machine.writes.length;

    const outcome = await trainer.letGo();

    expect(outcome).toStrictEqual({ kind: 'stopped' });
    const sent = machine.writes.slice(before).map((write) => [...write]);
    expect(sent).toStrictEqual([[FTMS_OP_CODE.stopOrPause, 0x01]]);
    expect(sent.some((write) => write[0] === FTMS_OP_CODE.reset)).toBe(false);
  });

  it('keeps control, so the next ride needs no fresh Request Control', async () => {
    // The whole cost of the Reset #442 first sent: every ride ended with the
    // rider asking for control again, for a release the trainer ignored.
    const trainer = control();
    await trainer.requestControl();
    await trainer.letGo();

    expect(trainer.hasControl()).toBe(true);
    // No target was ever written, so a Stop cannot have left one behind.
    expect(trainer.targetPower()).toStrictEqual({ kind: 'none' });
    await expect(trainer.setTargetPower(watts(150))).resolves.toBe(150);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 150 });
    expect(machine.writes.map((write) => write[0])).toStrictEqual([
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.stopOrPause,
      FTMS_OP_CODE.setTargetPower,
    ]);
  });

  it('says the target it had confirmed is now unknown, never none — PR #444 review', async () => {
    // ⚠️ The finding: after an acknowledged Stop this client recorded `none`,
    // and the ride screen said "No target set. The trainer is following your
    // effort." — while the measured trainer held 200 W with nothing watching
    // the rider's cadence. The machine acknowledged a Stop; it did not say it
    // let go, and on #372's trainer it did not.
    const trainer = control();
    await trainer.requestControl();
    await trainer.setTargetPower(watts(200));

    expect(await trainer.letGo()).toStrictEqual({ kind: 'stopped' });

    expect(trainer.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 200 });
    expect(trainer.hasControl()).toBe(true);
  });

  it('keeps an UNKNOWN target unknown through an acknowledged Stop — it does not become none', async () => {
    // The other half of the same finding: a target that timed out may be on
    // the machine, and a Stop the machine answered does not settle that.
    const fire: Array<() => void> = [];
    const trainer = control({
      scheduleTimeout: (_after, run) => {
        fire.push(run);
        return () => {
          fire.splice(fire.indexOf(run), 1);
        };
      },
    });
    await trainer.requestControl();
    machine.goSilent();
    const setting = trainer.setTargetPower(watts(240));
    await inFlight();
    fire.forEach((run) => {
      run();
    });
    await setting.catch(() => undefined);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 240 });

    const pending = trainer.letGo();
    await inFlight();
    machine.indicate(
      Uint8Array.from([
        FTMS_OP_CODE.responseCode,
        FTMS_OP_CODE.stopOrPause,
        FTMS_RESULT_CODE.success,
      ]),
    );

    expect(await pending).toStrictEqual({ kind: 'stopped' });
    expect(trainer.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 240 });
  });

  it('does NOT report a release as a loss of control', async () => {
    // ⚠️ The ride screen pauses a workout and shows "Control lost" on a loss.
    // Ending a workout must not do either.
    const reasons: ControlLossReason[] = [];
    const trainer = control();
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();

    await trainer.letGo();

    expect(reasons).toStrictEqual([]);
  });

  it('does not take control back on a 0xFF after the release', async () => {
    // With `reacquireControl` on — the default — a 0xFF during a ride means a
    // Request Control straight back. After the ride has ended that would be the
    // app taking the trainer without the rider doing anything.
    const reasons: ControlLossReason[] = [];
    const trainer = control();
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();
    await trainer.letGo();

    machine.status(Uint8Array.from([0xff]));
    await inFlight();

    expect(machine.writes.map((write) => write[0])).toStrictEqual([
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.stopOrPause,
    ]);
    expect(reasons).toStrictEqual([]);
    expect(trainer.hasControl()).toBe(false);
  });

  it('treats a 0xFF that arrives BEFORE the Stop is answered as part of the release', async () => {
    // PR #442's review: a status and an answer on two characteristics arrive in
    // no fixed order, and a flag set only on the answer read the 0xFF as a loss.
    const reasons: ControlLossReason[] = [];
    const trainer = control();
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();
    machine.goSilent();

    const pending = trainer.letGo();
    await inFlight();
    machine.status(Uint8Array.from([0xff]));
    await inFlight();
    machine.indicate(
      Uint8Array.from([
        FTMS_OP_CODE.responseCode,
        FTMS_OP_CODE.stopOrPause,
        FTMS_RESULT_CODE.success,
      ]),
    );

    expect(await pending).toStrictEqual({ kind: 'stopped' });
    await inFlight();
    expect(reasons).toStrictEqual([]);
    expect(machine.writes.map((write) => write[0])).toStrictEqual([
      FTMS_OP_CODE.requestControl,
      FTMS_OP_CODE.stopOrPause,
    ]);
  });

  it('treats a 0xFF as a loss again as soon as the next ride writes — no Request Control needed', async () => {
    // ⚠️ The half that a Stop-based release makes necessary. Control is KEPT,
    // so the next ride writes with no Request Control in between; a flag
    // cleared only by Request Control would silence a genuine loss mid-ride.
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();
    await trainer.letGo();
    await trainer.setTargetPower(watts(180));

    machine.status(Uint8Array.from([0xff]));

    expect(reasons).toStrictEqual(['permission-lost']);
  });

  it('treats a 0xFF as a loss again once the rider has taken control back', async () => {
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();
    await trainer.letGo();
    await trainer.requestControl();

    machine.status(Uint8Array.from([0xff]));

    expect(reasons).toStrictEqual(['permission-lost']);
  });

  it('says incomplete when the Stop is refused, and keeps what it believed about the target', async () => {
    const trainer = control();
    await trainer.requestControl();
    await trainer.setTargetPower(watts(200));
    machine.answer(FTMS_OP_CODE.stopOrPause, FTMS_RESULT_CODE.operationFailed);
    const before = machine.writes.length;

    const outcome = await trainer.letGo();

    expect(outcome.kind).toBe('incomplete');
    expect(
      outcome.kind === 'incomplete' && isSensorError(outcome.refusal, 'control-rejected'),
    ).toBe(true);
    // One write, and nothing sent after the refusal — no Reset, no flat road.
    expect(machine.writes.slice(before).map((write) => [...write])).toStrictEqual([
      [FTMS_OP_CODE.stopOrPause, 0x01],
    ]);
    expect(trainer.hasControl()).toBe(true);
    expect(trainer.targetPower()).toStrictEqual({ kind: 'confirmed', target: 200 });
  });

  it('says incomplete when the Stop goes unanswered', async () => {
    const timers: Array<() => void> = [];
    const trainer = control({
      scheduleTimeout: (_after, run) => {
        timers.push(run);
        return () => undefined;
      },
    });
    await trainer.requestControl();
    machine.goSilent();

    const pending = trainer.letGo();
    await inFlight();
    timers.at(-1)?.();
    const outcome = await pending;

    expect(
      outcome.kind === 'incomplete' && isSensorError(outcome.refusal, 'control-timed-out'),
    ).toBe(true);
  });

  it('rejects, and reports the loss, when the Stop is answered Control Not Permitted', async () => {
    // Somebody else has the machine. That is an involuntary loss, reported as
    // one — not folded into an outcome that reads like a release.
    const reasons: ControlLossReason[] = [];
    const trainer = control({ reacquireControl: false });
    trainer.onControlLost((reason) => reasons.push(reason));
    await trainer.requestControl();
    machine.answer(FTMS_OP_CODE.stopOrPause, FTMS_RESULT_CODE.controlNotPermitted);

    await expect(trainer.letGo()).rejects.toThrow(SensorError);
    expect(reasons).toStrictEqual(['permission-lost']);
  });

  it('refuses to release a machine it holds no control of, and writes nothing', async () => {
    const trainer = control();

    await expect(trainer.letGo()).rejects.toThrow(/has not been granted control/);
    expect(machine.writes).toHaveLength(0);
  });
});
