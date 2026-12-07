# ADR 0109: A post-quantum hybrid KEM for sealed requests

- **Status**: **Proposed**, 2026-12-07, for the owner. **Nothing is built until it is accepted**
  ([#3903](https://github.com/openzigs/onyourleft/issues/3903): *"Nothing ships before the ADR is
  accepted"*). Six questions for the owner are in D-9, each with a recommendation
- **Date**: 2026-12-07
- **Deciders**: **the owner**, who asked for quantum-safe encryption on 2026-12-07 (#3903, under
  [#3504](https://github.com/openzigs/onyourleft/issues/3504)). The author proposes the construction,
  the wire and the rollout, and each is marked *the author's choice* where it is made
- **Issue**: [#3903](https://github.com/openzigs/onyourleft/issues/3903). The measurements are
  [spike 0048](../spikes/0048-post-quantum-hybrid-hpke-and-a-crypto-inventory.md)
- **Number**: **0109**, the next free number on `main` on 2026-12-07
  ([`docs/agents/conventions.md`](../agents/conventions.md) §7). No open pull request or issue
  claimed it; 0098 and 0104 stay claimed by the open pull requests #2966 and #3464
- **Supersedes, once accepted, in part**: [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md)
  D-1 (a second suite beside its one), D-3 (the six-member port and, on the client only, *"there is
  no new dependency"*), D-4 (a third instance key and its statement) and D-9 (the envelope's `v`).
  If Q2 is answered yes, also [ADR 0014](0014-portable-identity.md) D-2's *"no cryptography
  dependency"*, for the client's X-Wing encapsulation only. ADR 0047 gains a dated `## Amendments`
  pointer in this pull request ([ADR 0013](0013-adr-amendments.md)); ADR 0014 gains one in the pull
  request that accepts Q2. No body is edited
- **Relates to**: ADR 0047 D-2 (replies derive from the request), D-5 (rotation and the no-going-back
  rule), D-11 (what the edge sees); [ADR 0079](0079-remote-access-without-a-domain-and-no-lan-only-http.md)
  (the tailnet and Funnel paths); [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md)
  D-2.3 (TLS ends on the hosted box); [ADR 0019](0019-signed-records-in-an-export.md) (signed
  records in an export)

## Context

### The problem, in one sentence

A sealed request through a Cloudflare tunnel is protected against the edge by HPKE alone, and ADR
0047's HPKE suite rests on X25519, so a request recorded today can be read once a cryptographically
relevant quantum computer exists, and with it the reply, whose keys come from the request (ADR 0047
D-2).

### What the spike found

[Spike 0048](../spikes/0048-post-quantum-hybrid-hpke-and-a-crypto-inventory.md) holds the inventory
and the measurements. In short:

- **The inventory** (spike §2): **the X25519 key exchange inside HPKE is the one secret a recording
  exposes that nothing else covers**, on a home instance reached through Cloudflare. TLS to the
  hosted box (Caddy 2.11.9, Go TLS) offers the hybrid X25519MLKEM768 group, as do current Chromium
  and iOS 26 clients. Everything at rest is 256-bit symmetric. Ed25519 device and instance keys,
  passkeys and every release signature are signatures, which a recording does not expose. The
  tailnet's WireGuard layer at the pinned `tailscale:v1.104.7` is classical, but TLS runs inside it.
- **The standard** (spike §4): `draft-ietf-hpke-pq-05` defines **MLKEM768-X25519, KEM `0x647a`**,
  which IANA's registry, Go's `crypto/hpke` and Apple's CryptoKit all call X-Wing. It changes no key
  schedule: only the KEM.
- **The instance can do it today** (spike §3.1): Node 26's WebCrypto has `MLKEM768-X25519` since
  v26.10.0 (the instance image is 26.14.0), and it **matched the X-Wing draft's three test vectors**.
  The hybrid `Decap` costs 58 µs against X25519's 26 µs.
- **The device cannot, from its platform** (spike §3.2, §4): no shipped Chromium WebCrypto has ML-KEM
  or X-Wing (Chrome's origin trial runs from 151 to 154), and nothing shows WebKit shipping it.
  iOS 26's native CryptoKit has X-Wing HPKE; Android has no platform API.
- **A library can** (spike §3.3): `@noble/post-quantum` 0.7.1 (MIT) matched the same vectors,
  deterministic encapsulation included, and agreed with Node on 200 of 200 exchanges. It costs
  16.8 KB gzipped and 0.6 ms per encapsulation in desktop Chromium. It is **not independently
  audited** and **not constant-time**.
- **No full HPKE vector exists for the proposed suite** (spike §3.4): the HPKE-PQ vectors carry
  `0x647a` only with ChaCha20-Poly1305.

## Decision

### D-1 — A second sealed suite: X-Wing, HKDF-SHA256, AES-128-GCM, mode `base`

**A sealed message may also be HPKE with KEM `0x647a` (MLKEM768-X25519, X-Wing), KDF `0x0001`
(HKDF-SHA256) and AEAD `0x0001` (AES-128-GCM), in `mode_base`.** ADR 0047's suite
(`0x0020 / 0x0001 / 0x0001`) stays beside it until D-7's last phase.

- **X-Wing** because it stays secure if **either** ML-KEM-768 or X25519 does, it is the one hybrid
  codepoint Node, Go, Apple and the library all name, and Node 26 has it natively on the instance.
- **The key schedule, `Export` and ADR 0047 D-2's reply derivation are unchanged.** The new suite's
  `suite_id` differs in its KEM bytes, so its keys are separate from the old suite's by
  construction. HPKE `info` becomes `"oyl-sealed-v2"`, *the author's choice*, so that nothing derived
  under one suite is ever mistaken for the other's by a reader of the code.
- **AES-128-GCM**, for ADR 0047 D-1's reason: X-Wing is a 128-bit-security KEM, and NIST defines its
  lowest post-quantum category by an AES-128 key search. The AEAD's code and RFC 9180 vectors are
  already in the gate. Q3 asks the owner whether to move to AES-256-GCM anyway.

**Rejected** (spike §5): ML-KEM-768 alone (`0x0041`), which gives up the classical hedge for a
32-byte saving; MLKEM768-P256 and MLKEM1024-P384, which buy nothing X25519 lacks and are marked
experimental in Node 26; a combiner of our own over today's DHKEM and a separate ML-KEM, which no
vector could gate; and HPKE `psk` mode, which needs a per-device secret delivered where the edge
cannot see it, as ADR 0047 D-1 already said.

### D-2 — The instance gets X-Wing from Node's WebCrypto, and the device from its platform or from one library

**On the instance**: WebCrypto `MLKEM768-X25519`, as `crypto.subtle`, in the same file as today's
X25519 (`apps/instance/src/auth/crypto.ts`), so ADR 0047 D-3's no-`node:crypto` rule holds. Node's
documentation marks it *"Stability 1.1 – active development"* and requires OpenSSL 3.5. **The
instance checks at start that the algorithm is there**, and an instance without it serves no hybrid
statement and goes on sealing classically, with a log line naming the reason.

**On the device**: the platform's WebCrypto X-Wing **when the web view has it**, detected at run time,
and until then **`@noble/post-quantum`'s `ml_kem768_x25519`**, pinned to an exact version and loaded
only when a sealed request is made. **That is the program's first cryptography dependency**, and Q2
asks the owner for it. *The author's choice*, for these reasons:

- **The device only encapsulates.** The secret the library handles is the request's ephemeral one,
  used once and dropped (ADR 0047 D-2). The instance's long-lived private key is only ever used by
  Node's native code, on the box. The library's two caveats, *not audited* and *not constant-time*,
  meet a secret that lives for one request on the rider's own phone, where code able to time it
  could read the request anyway.
- **It is checked by the same vectors as the platform**, through the same port (D-3), and a
  cross-check with the instance's implementation runs on every test run.
- **It is replaceable without a wire change**: when Chromium and WebKit ship X-Wing in WebCrypto, the
  detection picks the platform and the dependency can go, with no change to what is sent.

**Rejected**: a Capacitor plugin over CryptoKit (iOS 26 only) and a bundled native library (Android),
which is two native implementations and still leaves the web build needing JavaScript; and
**waiting for the platforms** (Q2's alternative), which leaves every sealed request through
Cloudflare exposed for as long as that takes, with no date from either engine.

### D-3 — The port grows by the KEM, and the gate checks every step it can

ADR 0047 D-3's port has *"exactly six members"* and its code says it *"must not grow a seventh"*.
This ADR changes that rule, and only by the KEM: **the port gains X-Wing key generation (instance
only), encapsulation and decapsulation**, and HPKE in `packages/domain` takes the KEM as a parameter
of the suite rather than assuming DHKEM(X25519). The port still hides every platform name, so the
two names the platforms use for the same KEM (Node's `MLKEM768-X25519`, Chrome's "X-Wing") never
reach `packages/domain`. Deterministic encapsulation from a given seed is reachable **in tests only**,
behind the `*-testing.ts` convention, as the ephemeral key is today.

**The gate**, which #3903's build owes:

1. **The KEM**: `draft-connolly-cfrg-xwing-kem`'s Appendix C vectors through **each** implementation:
   the public key from the seed and the shared secret from the ciphertext, and, where the
   implementation takes a seed, the ciphertext from encapsulation.
2. **The key schedule**: the HPKE-PQ vector `0x647a / 0x0001 / 0x0003`, whose `shared_secret`, `key`,
   `base_nonce`, `exporter_secret` and exports `packages/domain` computes with the vector's own
   `suite_id`, with no ChaCha20 cipher. There is no full vector for `0x647a / 0x0001 / 0x0001`
   (spike §3.4); the AEAD is gated by RFC 9180 A.1 as today. If one is published, it joins the gate.
3. **The two sides together**: a device-sealed request opened by the instance's implementation and a
   reply the other way, in one test, with the library and Node's WebCrypto.
4. **Tampering**: a flipped byte of `enc` must make the request fail to open. ML-KEM does not throw
   on a bad ciphertext (implicit rejection, spike §3.1), so this is the AEAD's refusal, and the test
   says so.
5. **No downgrade** (D-5), each rule red under mutation.
6. **Mutation-verified** under `CLAUDE.md` §5: at minimum, the classical KEM id in the new suite's
   `suite_id`, the old `info`, sealing classically after a hybrid statement was seen, and accepting
   a `v: 2` envelope under a classical key, must each turn a test red.

### D-4 — A third instance key, published in a statement old devices skip

- **The instance hybrid encryption key**: an X-Wing key pair, made and rotated **with** the X25519
  encryption key, under the same serial (ADR 0047 D-5), so one rotation makes both. Its private half
  is the 32-byte seed, wrapped as the others are (AES-256-GCM under a key derived from
  `OYL_INSTANCE_SECRET_KEY`), under a role of its own so it cannot be unwrapped as another role.
- **Its statement** is ADR 0047 D-4's with the purpose **`oyl-instance-key-v2`** and one more member,
  `"kem": "MLKEM768-X25519"`; `encryptionKey` is the 1,216-byte public key in hex, and `keyId` is
  the first 8 bytes of SHA-256 over it, as today. It is signed by the same Ed25519 identity key and
  served at `GET /v1/instance/keys` **beside** the classical statement.
- **Old devices keep working**: they skip a statement they cannot parse
  (`packages/domain/src/identity/instance-pin.ts` §`judgeInstanceKeys`), and
  `parseInstanceKeyStatement` refuses any purpose but `oyl-instance-key-v1`. So they never see the
  hybrid key and go on sealing `v: 1` to the classical one.

### D-5 — Which suite a device uses, and no going back

- **The envelope** is `{ "v": 2, "keyId", "enc", "ct" }` for the new suite, and `v: 1` is unchanged.
  A reply carries the request's `v`. The instance picks the suite by `v` and refuses a `keyId` that
  does not belong to that suite's key with ADR 0047 D-9's plaintext `instance_key_unknown`.
- **A device that understands `v: 2` seals with it whenever it trusts a hybrid statement**, and
  **once it has verified one for an instance, never seals `v: 1` to that instance again**: ADR 0047
  D-5's no-going-back rule, applied to the suite, kept per pin beside the highest serial.
- **Against an edge that strips the hybrid statements from the first fetch**: every sealed reply
  from an instance that holds a hybrid key says so **inside its ciphertext**, and the device then
  holds the same no-going-back mark. The edge cannot read or strip that today without breaking the
  AEAD, so a downgrade needs a quantum computer at the time of the request, which is outside the
  threat this ADR answers.

### D-6 — What it costs on the wire and on the box

- **Each request's `enc` grows from 32 to 1,120 bytes** (about 1,494 base64url characters), and ADR
  0047 D-9's outer body limit, which counts the envelope's own fields, grows with it.
- **Each hybrid statement is about 2.4 KB larger** than a classical one, on `GET /v1/instance/keys`.
- **The instance pays about 32 µs more per sealed request** (spike §3.1); the device pays one
  encapsulation, 0.6 ms in desktop Chromium with the library, more on a phone (not measured).
- **The app grows by about 17 KB gzipped**, loaded only when a sealed request is made.

### D-7 — The rollout, in three phases

1. **Build** (#3903's follow-up, after acceptance): D-1 to D-6, behind the instance's start check.
2. **On by default**: every instance with `OYL_INSTANCE_SECRET_KEY` makes and serves a hybrid key at
   its next rotation, and every app version from the build seals `v: 2`.
3. **Classical refused**: an instance stops accepting `v: 1` **only on a later owner decision**,
   once the oldest app version still supported seals `v: 2` (Q4). Until then an old app keeps
   working, classically.

### D-8 — Signatures move later, on a plan, not in this ADR

Not now: a recording does not expose a signature (Context). The plan, *the author's
recommendation* (spike §6.4), each step a decision of its own when its trigger arrives:

- **The device key** moves to an **Ed25519 + ML-DSA-65 pair, both signatures required**, when
  Chromium and WebKit ship ML-DSA in WebCrypto. It must stay a non-extractable key (ADR 0014 D-3),
  which a JavaScript ML-DSA cannot be, so it waits for the platform.
- **The instance identity key** may move first: Node 26 signs ML-DSA-65, and a device only verifies,
  which needs no secret. It is a new pin, so it fits a planned `rotate-identity` (ADR 0047 D-5).
- **Signed activity records** (ADR 0019): a record signed only with Ed25519 stops proving its author
  once a quantum computer exists. Re-signing a device's records with its hybrid key belongs to the
  device-key step.
- **Release, image and APK signatures and passkeys** follow their own tooling, each checked at use.

### D-9 — The owner's questions

| # | Question | Recommendation |
|---|---|---|
| Q1 | Is X-Wing (MLKEM768-X25519, `0x647a`) the hybrid KEM? | **Yes** (D-1) |
| Q2 | May the app depend on `@noble/post-quantum` (MIT, not independently audited, not constant-time) for its X-Wing encapsulation, until the web views ship X-Wing in WebCrypto? The alternative is to wait for the platforms, with no date from either engine | **Yes**, pinned exactly, encapsulation only, loaded on use, dropped when the platform has it (D-2) |
| Q3 | Keep AES-128-GCM, or move the new suite to AES-256-GCM? | **Keep AES-128-GCM** (D-1). AES-256-GCM would match Apple's suite and buy a margin the KEM does not, at the cost of a port change and of the RFC 9180 A.1 gate for the new suite |
| Q4 | When does an instance stop accepting classical sealed requests? | **Not now**: by a later owner decision, once the oldest supported app seals `v: 2` (D-7) |
| Q5 | Start the signature migration now? | **No**: on D-8's triggers. Re-read when Chromium or WebKit ships ML-DSA in WebCrypto |
| Q6 | File the two smaller follow-ups the inventory found (spike §6.5): bump the home compose file's `tailscale/tailscale` from v1.104.7 to 1.106 or later for its hybrid WireGuard handshake, and confirm `cloudflared`'s post-quantum default at its next bump? | **Yes**, as separate issues, independent of Q1 to Q5 |

## Consequences

### What this enables

- **A sealed request recorded through Cloudflare's edge stays sealed** against a future quantum
  computer, unless both ML-KEM-768 and X25519 fall.
- On the hosted box, where TLS is already hybrid, it adds a second post-quantum layer that does not
  depend on the client offering the hybrid TLS group.
- Old apps and old instances keep working, classically, through phase 2.

### What this costs, stated plainly

- **The program's first cryptography dependency** (Q2), in the app, unaudited, until the platforms
  catch up.
- **A suite whose X-Wing draft is not yet an RFC.** Its codepoint is registered, and the gate pins
  its vectors; if the draft changes them, the build changes with it.
- **A gate with one step checked in pieces** (D-3 item 2), because no full vector exists for the
  suite.
- **About 1.1 KB more per request**, 2.4 KB more per statement, 32 µs more per request on the box,
  17 KB more in the app.
- **A second key to rotate, wrap, back up and restore**, though always with the first.

### Constraints this places on other work

- A new sealed route needs nothing new: the suite is below the route table.
- **No code may seal classically to an instance once the device holds the no-going-back mark**
  (D-5).
- **The port's KEM members are the only way into X-Wing**, and no package outside the port's two
  implementations may name the library or the platform algorithm.
- Until it is accepted, ADR 0047 stands unchanged.
