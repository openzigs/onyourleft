// SPDX-License-Identifier: Apache-2.0

/** What `strings.test.ts` and its child process agree on. */

/** Developer fields in each record of the file the child builds. */
export const FIELDS_PER_RECORD = 200;

/** The width of each, which is the most a FIT field has. */
export const FIELD_BYTES = 255;

export interface StringsReport {
  readonly inputBytes: number;
  /** How many decoded fields carried text. */
  readonly strings: number;
  /** The characters in all of them together. */
  readonly characters: number;
}
