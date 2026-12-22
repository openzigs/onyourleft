// SPDX-License-Identifier: Apache-2.0

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  buildingFieldCaseTile,
  HOSTILE_BUILDING_FIELD_CASES,
  HOSTILE_FIXTURES,
  HOSTILE_ROAD_FIELD_CASES,
  LIMIT_NAMES,
  NAMED_FIXTURES,
  roadFieldCaseTile,
  tileAtLimit,
  tileOverLimit,
} from './testing';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * The named fixtures' digests. The encoder is deterministic, so the code in
 * `fixtures/` is the fixture; this pins what it writes, and a change that moves
 * a byte has to change a line here too.
 */
const DIGESTS: Readonly<Record<string, string>> = {
  residentialBlock: '58747e01388ac26047bb00017cc0bcf1a8ea60b96bc414ddb58ef8114a56437b',
  woodWithHole: 'b80b0fe8086400cdb5f1e0bdd4bfe0795d93c64ade61306378c2f9fa9f541f68',
  lake: 'be4cc2dd1a6e37408137c704f712d9d5e97a6f029f67eda7786037f07357c2e5',
  sidewalk: 'd3be4fa925a4fa736f16319e6edeece2124a8dd29ab4200da4d3ad829964c936',
  buildingPart: 'af4566be1ffb30a9abb4d78678fb87bd87b31537ddd2a3609636dbfad403db44',
  streets: '9f82afda59a4e382e29f04249efdac8a0118f587fb51c9ba03ce79ae3f896c90',
  places: '9851995321b9ab45bce3c24df91e06b9f33fa6949f846806cdaf111a1ffd6d5d',
  buildingFields: '28639c36c4c37e47b25fa3e4af834afd3ae772121bf486742dbe6bcc72f27dd7',
  waterLines: '006e9d5229c38c320fd24d126ef189a2683fcb34b26b460eba06eb180e3531a7',
  pitches: '56edbaaa35b43882a6c6fd88d798cdb99aaab011fb70fe810564a7bd97e9a892',
  roadFields: '961e7637fd6dec3135f045c86f430c6ebe7b91dd891f1097610306726317c43c',
  pois: '2f45d4fe7f7673c7375d0c27a328ea8a4c50271827ab6a83553c86fe521689ce',
  signals: 'e484b4366047ce0e3801064f3edbd7ee4d3759be6ef3891bd1ffcdf98383d84d',
};

describe('the synthetic fixtures', () => {
  it('are deterministic: two builds are byte-identical', () => {
    for (const build of Object.values(NAMED_FIXTURES)) expect(build()).toEqual(build());
    for (const limit of LIMIT_NAMES) {
      expect(sha256(tileAtLimit(limit))).toBe(sha256(tileAtLimit(limit)));
      expect(sha256(tileOverLimit(limit))).toBe(sha256(tileOverLimit(limit)));
    }
    for (const fixture of HOSTILE_FIXTURES)
      expect(sha256(fixture.bytes())).toBe(sha256(fixture.bytes()));
    for (const fieldCase of HOSTILE_BUILDING_FIELD_CASES)
      expect(sha256(buildingFieldCaseTile(fieldCase))).toBe(
        sha256(buildingFieldCaseTile(fieldCase)),
      );
    for (const fieldCase of HOSTILE_ROAD_FIELD_CASES)
      expect(sha256(roadFieldCaseTile(fieldCase))).toBe(sha256(roadFieldCaseTile(fieldCase)));
  });

  it('are pinned by digest', () => {
    const got = Object.fromEntries(
      Object.entries(NAMED_FIXTURES).map(([name, build]) => [name, sha256(build())]),
    );
    expect(got).toEqual(DIGESTS);
  });
});
