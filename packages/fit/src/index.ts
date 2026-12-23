// SPDX-License-Identifier: Apache-2.0

/**
 * `@onyourleft/fit` — the FIT / GPX / TCX codec.
 *
 * **The FIT decoder is here** (#30). The encoder is #31 and GPX/TCX import and
 * export are #32. Alongside it this package holds what all three are tested
 * against: the synthetic fixture corpus in `fixtures/`, the generator that
 * produces it in `tools/fixture-corpus/`, and the one piece of it that is
 * program-wide rather than corpus-local — the ADR 0004 decision G region check
 * exported below.
 *
 * Everything here obeys [ADR 0006](../../docs/adr/0006-fit-codec-licensing.md):
 * the FIT container and the decoder's profile subset are implemented from the
 * public protocol documentation, and nothing carrying Garmin's terms is in this
 * package, its dependencies or its toolchain. `README.md` records where every
 * number the decoder relies on came from, and `fixtures/README.md` records the
 * same for the corpus — separately, so a disagreement is visible. R2 requires
 * both.
 */

export type { SyntheticTestRegion, SyntheticTestRegionId } from './synthetic-test-regions';

export {
  assertInsideSyntheticTestRegion,
  isInsideSyntheticTestRegion,
  SYNTHETIC_TEST_REGION_IDS,
  SYNTHETIC_TEST_REGIONS,
  SyntheticTestRegionError,
  syntheticTestRegionOf,
} from './synthetic-test-regions';

// --- The fault lists every decoder below collects into -----------------------

export { MAXIMUM_FAULTS_PER_CODE } from './fault-list';

// --- The most points a GPX, a TCX or a route is read with --------------------

export { MAXIMUM_POINTS } from './point-limit';

// --- The FIT decoder (#30) --------------------------------------------------

export * from './decode';

// --- The FIT encoder (#31) --------------------------------------------------

export * from './encode';

// --- GPX 1.1 and TCX v2 (#32) -----------------------------------------------

export * from './xml';

// --- Route import (#89) -----------------------------------------------------
//
// One function, and it is a composition rather than a codec: the #32 decoder,
// then `@onyourleft/domain`'s route profile. It is here because this is the
// only package that may depend on both.

export * from './route';
