// SPDX-License-Identifier: Apache-2.0

/**
 * What decoding a large FIT file costs, measured — #127.
 *
 * #127 measured a 4.39 MiB file retaining ~354 MiB and asked for *"a test [that]
 * decodes a large fixture and asserts a bound on retained heap — measured, not
 * assumed, and expressed against the input size so it cannot silently rot into a
 * tautology"*. Every clause of that sentence decided something here.
 *
 * ## Why a child process, and not `process.memoryUsage()`
 *
 * Because the number that matters is a **peak**, and this one is unobservable
 * from inside the runtime that has it. A decode is synchronous, so no timer, no
 * microtask and no other thread gets to sample the heap while it runs; and by
 * the time `decodeFitActivity` returns, the intermediate whose size is the whole
 * subject has already become collectable. Measured on the 4.55 MiB file below,
 * `heapUsed` after a forced collection reads **47.9 MiB for the array spelling
 * and 48.4 MiB for the streaming one** — the two are indistinguishable, because
 * what survives each call is the same activity. A test written that way would
 * have passed against the unfixed decoder, which is the trap docs/agents/quality-gate.md §5 names.
 *
 * `process.resourceUsage().maxRSS` *is* a real peak and was tried second. It
 * separates the two (19–28 bytes per input byte streaming, 129 array) but its
 * streaming figure moved by 40% between runs on one machine, because RSS
 * includes heap pages V8 grew and has not returned. A bound of 32 with a
 * measurement that wanders to 28 is a flake waiting for a slower runner.
 *
 * So: run the decode in a process whose old space is capped at
 * `MAXIMUM_RETAINED_BYTES_PER_INPUT_BYTE × the input's own length`, and let V8
 * decide. Exceeding the cap aborts. That is a peak measurement, it is expressed
 * against the input size by construction, and it has no variance to speak of.
 *
 * ## Both directions, so the bound cannot become a tautology
 *
 * A ceiling every implementation passes is a comment. So the same cap is applied
 * to the spelling #127 was filed about — `decodeActivity(readFitContainer(...))`,
 * which builds the whole `FitMessage[]` — and that arm is **required to abort**.
 * Raising the constant until the streaming arm is comfortable would eventually
 * turn that second assertion red, which is the point of having it.
 *
 * Measured thresholds on the 4.55 MiB file, Node 24, by bisecting the cap:
 *
 *     streaming    decodes at 65 MiB, aborts at 60
 *     array        aborts at 420 MiB, and at every value below it
 *     the cap       145 MiB  (32 x 4 775 416 bytes)
 *
 * — a 2.2x margin under the cap and a 2.9x margin over it. The interpreter's own
 * baseline is inside the same cap rather than added to it, which makes the bound
 * conservative rather than generous.
 *
 * Read again on Node 26.15 under `heapCapFlags` (#4817), which each decode here
 * has now, so that a busy machine does not move them: streaming decodes at
 * 65 MiB and aborts at 55, as it did without them, and the array arm at the
 * size it runs (`VACUITY_COPIES`, a cap of 37 MiB) aborts at 105. The two
 * children of "the harness that measures it" decode nothing and do without
 * them: one has no cap, and the other must abort.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MAXIMUM_RETAINED_BYTES_PER_INPUT_BYTE } from '../../src';
import { CORPUS_DIRECTORY } from '../fixture-corpus/corpus-files';
import type { DecodeMode, DecodeReport } from './child-contract';
import { SOURCE_FIXTURE, SOURCE_RECORD_COUNT } from './child-contract';
import { heapCapFlags } from './heap-cap';
import { repeatFitDataSection } from './large-file';

/**
 * How many times the 3 427-byte baseline ride is repeated: 4.55 MiB, 168 000
 * records.
 *
 * Chosen to sit just above the 4.39 MiB file #127 measured, so the assertion is
 * about the size that was actually reported rather than about an extrapolation
 * from it. Larger would widen the margins and cost seconds; this is enough.
 */
const COPIES = 1400;

/**
 * The copies the "bound is not vacuous" arm decodes: 1.14 MiB. The array
 * spelling aborts under its own cap at this size, in 0.41 s locally against
 * 1.12 s at {@link COPIES}; on CI that arm took 4.4 to 4.8 s of a 5 s default.
 */
const VACUITY_COPIES = 350;

const MIB = 1024 * 1024;

const CHILD = join(import.meta.dirname, 'decode-under-a-heap-cap.ts');
const TYPE_RESOLVER = join(import.meta.dirname, '..', 'ts-extensionless-resolve.mjs');

const SOURCE = Uint8Array.from(readFileSync(join(CORPUS_DIRECTORY, SOURCE_FIXTURE)));

interface Attempt {
  readonly aborted: boolean;
  /**
   * The child died because V8 could not grow the heap — not merely that it
   * failed.
   *
   * `aborted` is `report === undefined`, which is true for a bad module
   * specifier, a missing fixture, a `spawnSync` timeout and any throw in the
   * child. That is harmless for the streaming arm, which asserts `false`: those
   * failures make it red, which is correct. It is **not** harmless for the
   * vacuity arm, whose whole job is to fail — there, every one of those is a
   * silent pass, and the assertion that the bound is not vacuous would itself
   * be vacuous.
   *
   * Measured, same machine:
   *
   *   heap exhaustion  status null  signal SIGABRT  stderr: FATAL ERROR ... heap
   *   ordinary throw   status 1     signal null     stderr: no heap wording
   */
  readonly heapExhausted: boolean;
  readonly report: DecodeReport | undefined;
  readonly detail: string;
}

/** V8's own wording when it gives up on the heap, across the forms it takes. */
const HEAP_EXHAUSTION = /JavaScript heap out of memory|Reached heap limit|FATAL ERROR/i;

/**
 * Decode in a child process whose old space is capped, and say what happened.
 *
 * `--max-old-space-size` takes whole mebibytes, so the cap is rounded **up**:
 * rounding down would make the bound slightly stricter than the constant says,
 * and a test that is stricter than the thing it documents fails for a reason
 * nobody can look up.
 */
function decodeUnderCap(mode: DecodeMode, copies: number, capBytes: number): Attempt {
  const child = spawnSync(
    process.execPath,
    [
      ...heapCapFlags(Math.ceil(capBytes / MIB)),
      '--import',
      TYPE_RESOLVER,
      CHILD,
      String(copies),
      mode,
    ],
    { encoding: 'utf8', timeout: 120_000 },
  );
  const stdout = child.stdout;
  const report =
    child.status === 0 && stdout.trim() !== ''
      ? (JSON.parse(stdout.trim()) as DecodeReport)
      : undefined;
  return {
    // V8 aborts on a heap it cannot grow, which surfaces as SIGABRT on POSIX
    // and as a non-zero status elsewhere. Either is "it did not fit"; what
    // would not be is a clean exit with no output, so `report` is checked too.
    aborted: report === undefined,
    heapExhausted: child.signal === 'SIGABRT' || HEAP_EXHAUSTION.test(child.stderr),
    report,
    detail: `status ${String(child.status)} signal ${String(child.signal)}\n${child.stderr.slice(-800)}`,
  };
}

describe('the harness that measures it', () => {
  it('does not call an ordinary failure a heap exhaustion', () => {
    // The distinction the vacuity arm depends on. Before `heapExhausted`
    // existed, `aborted` was `report === undefined` — true for a bad module
    // specifier, a missing fixture, a `spawnSync` timeout and any throw — so
    // the arm asserting "this must fail" passed on all of them, and the test
    // proving the bound is not vacuous was itself vacuous.
    //
    // A child that throws immediately, under a heap large enough that nothing
    // is short of memory.
    const child = spawnSync(process.execPath, ['-e', 'throw new Error("not a heap problem")'], {
      encoding: 'utf8',
    });
    expect(child.status).toBe(1);
    expect(child.signal).toBeNull();
    expect(HEAP_EXHAUSTION.test(child.stderr)).toBe(false);
  });

  it('recognises a real one', () => {
    // The other direction, so the matcher is not merely strict. This is V8
    // being asked to grow past a 20 MiB old space, which is the same mechanism
    // the array arm relies on and none of this file's own cap arithmetic.
    const child = spawnSync(
      process.execPath,
      ['--max-old-space-size=20', '-e', 'const a=[];for(;;){a.push(new Array(1e6).fill(0));}'],
      { encoding: 'utf8' },
    );
    expect(child.signal === 'SIGABRT' || HEAP_EXHAUSTION.test(child.stderr)).toBe(true);
  });
});

describe('decoding a large FIT file', () => {
  const bytes = repeatFitDataSection(SOURCE, COPIES);
  const cap = MAXIMUM_RETAINED_BYTES_PER_INPUT_BYTE * bytes.length;
  // The vacuity arm runs a smaller file under the cap the same constant gives
  // it: the array spelling retains ~92 bytes per input byte against a bound of
  // 32, at any size, and it dies when it reaches the cap, so a quarter of the
  // file is a quarter of the time (#2527).
  const vacuityBytes = repeatFitDataSection(SOURCE, VACUITY_COPIES);
  const vacuityCap = MAXIMUM_RETAINED_BYTES_PER_INPUT_BYTE * vacuityBytes.length;

  it('builds a file the size #127 is about', () => {
    // The measurement is only about a large file if the file is large. #127's
    // was 4.39 MiB; this is 4.55.
    expect(bytes.length).toBeGreaterThan(4.39 * MIB);
    expect(bytes.length).toBeLessThan(8 * MIB);
  });

  // #2527, #1688's ruling: neither case carries a timeout of its own. Each is
  // one child process decoding a file under the cap, where each had 120 s. The
  // second ran 4.4 to 4.8 s on CI at the full size, so it decodes a quarter of
  // it (see {@link VACUITY_COPIES}); the first runs 2.1 to 2.3 s there. The child's own `spawnSync`
  // timeout above stays: a synchronous spawn is not something Vitest can stop.
  it('stays inside a heap capped at the bound this package declares', () => {
    const attempt = decodeUnderCap('streaming', COPIES, cap);
    expect(attempt.aborted, `the streaming decode did not finish: ${attempt.detail}`).toBe(false);
    // Every record of every copy, so the cap was met by decoding the file and
    // not by decoding less of it.
    expect(attempt.report?.records).toBe(SOURCE_RECORD_COUNT * COPIES);
    expect(attempt.report?.inputBytes).toBe(bytes.length);
  });

  it('does not, when the message stream is materialised — so the bound is not vacuous', () => {
    // The shape #127 was filed about, under the identical cap. If this ever
    // passes, either the constant has been raised until nothing can fail it
    // or `readFitContainer` has stopped building the array — and in the
    // second case this file is what should be rewritten, deliberately.
    const attempt = decodeUnderCap('array', VACUITY_COPIES, vacuityCap);
    expect(
      attempt.aborted,
      `materialising ${String(SOURCE_RECORD_COUNT * VACUITY_COPIES)} messages fitted inside ` +
        `${String(Math.ceil(vacuityCap / MIB))} MiB, which it must not: ${attempt.detail}`,
    ).toBe(true);
    // And it must have died of the heap, not of anything else. Without this
    // the arm passes on a typo in the child's path — which is the same shape
    // as the bound it exists to disprove.
    expect(
      attempt.heapExhausted,
      `the array decode failed, but not by exhausting the heap: ${attempt.detail}`,
    ).toBe(true);
  });
});
