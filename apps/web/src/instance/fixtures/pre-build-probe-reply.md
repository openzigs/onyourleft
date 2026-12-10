<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# The pre-build probe fixture (#3913, ADR 0109 D-3 item 10)

`pre-build-probe-reply.json` is what an instance from **before** the X-Wing build answers when a
device sends it the sealed probe. It was recorded, not written: the program below ran at commit
`0e729b073c59749c8dd24c0120170b04d5bdfc56` (`main` after `e010f8da8`), whose
`apps/instance/src/sealed/routes.ts` answers an unknown sessionless inner path with a sealed
`unauthenticated`, carrying neither `{ hybrid, serial }` nor the mark. The fixture is pinned here so
that the test (`hybrid-sealing.test.ts`, "a pre-build instance") cannot drift with the code it
describes.

The two private keys in it are test keys made for this recording and nothing else: the instance
key that recording's test world generated, and a fixed device ephemeral key, so that the
recorded reply opens under a request the test seals again with the same ephemeral key.

Run with `pnpm exec vitest run src/sealed/record-pre-build-probe.test.ts` in `apps/instance`
at that commit, on Node 26.13.0:

```ts
// SPDX-License-Identifier: AGPL-3.0-or-later
// Run at commit 0e729b073 (main, after e010f8da8) to record what a pre-build
// instance's POST /v1/sealed answers a probe (#3913, ADR 0109 D-3 item 10).
import { writeFileSync } from 'node:fs';

import {
  encodeFrame,
  fromHex,
  pad,
  SEALED_PATH,
  sealedRequestAad,
  toBase64url,
  toHex,
  utf8Encode,
} from '@onyourleft/domain';
import { setupBaseSenderWithEphemeral } from '@onyourleft/domain/hpke-testing';
import { it } from 'vitest';

import { instanceHpkePrimitives } from '../auth/crypto.ts';
import { startIdentityInstance, TEST_ORIGIN } from '../auth/identity-testing.ts';
import { privateSpellings, secretBytes } from '../keys/instance-keys-testing.ts';
import { currentKey } from './sealed-testing.ts';

/** RFC 8410's PKCS #8 prefix for a raw X25519 private key. */
const PREFIX = fromHex('302e020100300506032b656e04220420', 'prefix');
/** A fixed device ephemeral key: test-only, published with the fixture. */
const EPHEMERAL_PRIVATE = '7'.repeat(64);

it('records a pre-build instance answering a sealed probe', async () => {
  const world = await startIdentityInstance();
  try {
    const key = await currentKey(world);
    const row = (await world.freshRead((store) => store.listInstanceKeys())).find(
      (each) => each.keyId === key.keyId,
    );
    if (row === undefined) throw new Error('no key row');
    const spellings = await privateSpellings(row, secretBytes(7), TEST_ORIGIN);
    const instancePrivate = spellings[4]; // the raw 32-byte scalar, lowercase hex
    const raw = fromHex(EPHEMERAL_PRIVATE, 'ephemeral');
    const pkcs8 = new Uint8Array(PREFIX.length + 32);
    pkcs8.set(PREFIX, 0);
    pkcs8.set(raw, PREFIX.length);
    const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'X25519' }, true, ['deriveBits']);
    const jwk = await crypto.subtle.exportKey('jwk', privateKey);
    const publicKey = Uint8Array.from(Buffer.from(jwk.x ?? '', 'base64url'));
    const sender = await setupBaseSenderWithEphemeral(
      instanceHpkePrimitives,
      key.publicKey,
      utf8Encode('oyl-sealed-v1'),
      { publicKey, privateKey },
    );
    const binding = { instanceOrigin: TEST_ORIGIN, keyId: key.keyId, tokenSha256: null };
    const header = {
      method: 'POST',
      path: '/v1/sealed/probe',
      issuedAt: Math.floor(world.clock.ms / 1000),
      appVersion: '0.9.0',
    };
    const ct = await sender.seal(sealedRequestAad(binding), pad(encodeFrame(header, new Uint8Array(0))));
    const envelope = { v: 1, keyId: key.keyId, enc: toBase64url(sender.enc), ct: toBase64url(ct) };
    const response = await world.instance.handler(
      new Request(`http://instance.invalid${SEALED_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(envelope),
      }),
    );
    const served = await world.instanceKeys.served();
    const serial = served.statements.find((each) => each.statement.keyId === key.keyId)?.statement.serial;
    writeFileSync(
      'pre-build-probe-reply.json',
      JSON.stringify(
        {
          recordedAt: new Date().toISOString(),
          instanceOrigin: TEST_ORIGIN,
          instanceKeyId: key.keyId,
          instancePublicKey: toHex(key.publicKey),
          instancePrivateKey: instancePrivate,
          serial,
          ephemeralPrivateKey: EPHEMERAL_PRIVATE,
          ephemeralPublicKey: toHex(publicKey),
          status: response.status,
          reply: await response.json(),
        },
        null,
        2,
      ),
    );
  } finally {
    await world.close();
  }
});
```
