// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One long walk as several cases — #5173.
 *
 * For a walk whose every step follows from the one before it, a frame at a
 * time, so that it cannot be cut into stretches walked apart: under coverage
 * on the CI runner one such case took most of a case's 5 s, or all of it. The
 * walk is a generator that yields at the end of each part. The first case to
 * ask for a part walks up to it from where the last one stopped, and a case
 * run alone walks there from the start, so every step is walked once, in
 * order, whatever is run.
 *
 * ⚠️ A step that throws stops the walk for good, and every later part throws
 * the same: a walk that failed is never read as one that ended.
 */
export function inParts<Result>(walk: () => Generator<undefined, Result, undefined>): {
  readonly to: (part: number) => void;
  readonly end: () => Result;
} {
  let walking: Generator<undefined, Result, undefined> | undefined;
  let walked = 0;
  let ended: { readonly result: Result } | undefined;
  let failed: { readonly error: unknown } | undefined;
  const on = (): void => {
    if (failed !== undefined) throw failed.error;
    walking ??= walk();
    try {
      const { done, value } = walking.next();
      if (done === true) ended = { result: value };
      else walked += 1;
    } catch (error) {
      failed = { error };
      throw error;
    }
  };
  return {
    to: (part) => {
      while (walked < part) {
        if (ended !== undefined) throw new Error(`the walk has ${String(walked)} parts`);
        on();
      }
    },
    end: () => {
      while (ended === undefined) on();
      return ended.result;
    },
  };
}
