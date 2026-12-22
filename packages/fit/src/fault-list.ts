// SPDX-License-Identifier: Apache-2.0

/**
 * The list a decoder collects its recoverable faults in.
 *
 * A caller reads the list to say what kinds of thing were wrong with a file
 * and where the first of each is; it does not need the hundred-thousandth
 * out-of-range reading to say that some readings were out of range. So the
 * list keeps at most {@link MAXIMUM_FAULTS_PER_CODE} faults of each code, the
 * first ones found, in the order they were found.
 *
 * Bounded per code rather than in total so that no kind of fault is lost: a
 * file whose every reading is out of range and which is also cut short still
 * says both.
 *
 * It is what a decoder collects INTO. What a decoder hands back is a plain
 * array of the same faults (`[...faults]`), so a caller holds an `Array` and
 * nothing that behaves unlike one.
 */

/**
 * The most faults of one code a decode keeps: **1 000**.
 *
 * How the number was chosen: every committed fixture decodes with fewer than
 * a hundred faults of any one code, and the import report says one sentence
 * for each kind, however many there are. A thousand keeps every fault of an
 * ordinary damaged file.
 *
 * A list holding exactly this many of a code may have left later ones out.
 */
export const MAXIMUM_FAULTS_PER_CODE = 1_000;

class FaultList<F extends { readonly code: string }> extends Array<F> {
  /** What `map`, `filter` and `slice` hand back is a plain array. */
  static override get [Symbol.species](): ArrayConstructor {
    return Array;
  }

  readonly #kept = new Map<string, number>();

  override push(...faults: F[]): number {
    for (const fault of faults) {
      const kept = this.#kept.get(fault.code) ?? 0;
      if (kept >= MAXIMUM_FAULTS_PER_CODE) continue;
      this.#kept.set(fault.code, kept + 1);
      super.push(fault);
    }
    return this.length;
  }
}

/**
 * An empty fault list, or one holding `seed` under the same bound.
 *
 * An array in every respect but one: `push` leaves out a fault whose code the
 * list already holds {@link MAXIMUM_FAULTS_PER_CODE} of.
 */
export function faultList<F extends { readonly code: string }>(seed: readonly F[] = []): F[] {
  const list = new FaultList<F>();
  list.push(...seed);
  return list;
}
