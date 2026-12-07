# ADR 0109: A post-quantum hybrid KEM for sealed requests

- **Status**: **Proposed**, 2026-12-07. The owner answered D-9's six questions on 2026-12-07
  (comment on [#3903](https://github.com/openzigs/onyourleft/issues/3903)), after a Fable 5.2
  security review of the first draft. **It is marked Accepted only after a Fable re-check of this
  revised text.** Nothing is built until then (#3903: *"Nothing ships before the ADR is accepted"*)
- **Date**: 2026-12-07
- **Deciders**: **the owner**, who asked for quantum-safe encryption on 2026-12-07 (#3903, under
  [#3504](https://github.com/openzigs/onyourleft/issues/3504)) and ruled on D-9 the same day. The
  author proposes the construction, the wire and the rollout, and each is marked *the author's
  choice* where it is made
- **Issue**: [#3903](https://github.com/openzigs/onyourleft/issues/3903). The measurements are
  [spike 0048](../spikes/0048-post-quantum-hybrid-hpke-and-a-crypto-inventory.md). The build is
  [#3913](https://github.com/openzigs/onyourleft/issues/3913); the follow-ups are
  [#3914](https://github.com/openzigs/onyourleft/issues/3914) (tailscale),
  [#3915](https://github.com/openzigs/onyourleft/issues/3915) (`cloudflared`) and
  [#3916](https://github.com/openzigs/onyourleft/issues/3916) (removing the library)
- **Number**: **0109**, the next free number on `main` on 2026-12-07
  ([`docs/agents/conventions.md`](../agents/conventions.md) §7). No open pull request or issue
  claimed it; 0098 and 0104 stay claimed by the open pull requests #2966 and #3464
- **Supersedes, once accepted, in part**: [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md)
  D-1 (a second suite beside its one), D-3 (the six-member port and, on the client only, *"there is
  no new dependency"*), D-4 (a third instance key and its statement), D-6 (the card gains a flag) and
  D-9 (the envelope's `v`). Also [ADR 0014](0014-portable-identity.md) D-2's *"no cryptography
  dependency"*, for the client's X-Wing encapsulation only (Q2, answered yes). ADR 0047 gains a dated
  `## Amendments` pointer in this pull request ([ADR 0013](0013-adr-amendments.md)); ADR 0014 gains
  one in the pull request that marks this ADR Accepted. No other ADR's body is edited
- **Does not supersede**: ADR 0014's rule that *"Nothing is silently re-signed"* (its key-loss
  consequence) and its D-9 amendment of #881 (*"A record already signed is never re-signed into a
  new version"*). D-8 keeps both; see there
- **Relates to**: ADR 0047 D-2 (replies derive from the request), D-5 (rotation and the no-going-back
  rule), D-6 (the instance card), D-8 (the sender is proved inside the ciphertext), D-11 (what the
  edge sees); [ADR 0079](0079-remote-access-without-a-domain-and-no-lan-only-http.md) (the tailnet
  and Funnel paths); [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) D-2.3
  (TLS ends on the hosted box); [ADR 0019](0019-signed-records-in-an-export.md) (signed records in
  an export)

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
  exposes that nothing in the program can cover by itself**, on a home instance reached through
  Cloudflare. Everything at rest is 256-bit symmetric. Ed25519 device and instance keys, passkeys and
  every release signature are signatures, which a recording does not expose. **Every other path is
  TLS, and is as post-quantum as its two ends**: hybrid where both offer X25519MLKEM768, classical
  otherwise. ⚠️ **The app's iOS deployment target is 17.0, and only iOS 26 offers the hybrid group**,
  so on iOS 17 and 18 the TLS to the hosted box, to Funnel and to `tailscale serve` is classical, and
  so are room sockets and unsealed routes on those paths. The instance's own outbound TLS (the model
  provider, S3-compatible blob storage, SMTP) runs on Node 26, which offers X25519MLKEM768 by
  default; whether it is negotiated depends on the far end. The device's map tile, terrain and
  routing hosts, the Discord voice link and the tailnet's WireGuard layer at `tailscale:v1.104.7`
  are in the spike's rows.
- **The standard** (spike §4): `draft-ietf-hpke-pq-05` defines **MLKEM768-X25519, KEM `0x647a`**,
  which IANA's registry, Go's `crypto/hpke` and Apple's CryptoKit all call X-Wing.
  `draft-connolly-cfrg-xwing-kem` defines X-Wing itself and its vectors, and
  `draft-irtf-cfrg-concrete-hybrid-kems` defines the same construction as the CFRG's concrete hybrid
  KEM. It changes no HPKE key schedule: only the KEM.
- **The instance can do it today** (spike §3.1): Node 26's WebCrypto has `MLKEM768-X25519` since
  v26.10.0 (the instance image is 26.14.0), and it **matched the X-Wing draft's three test vectors**.
  The hybrid `Decap` costs 58 µs against X25519's 26 µs.
- **The device cannot, from its platform** (spike §3.2, §4): no shipped Chromium WebCrypto has ML-KEM
  or X-Wing (Chrome's origin trial runs from 151 to 154), and nothing shows WebKit shipping it.
  iOS 26's native CryptoKit has X-Wing HPKE; Android has no platform API.
- **A library can** (spike §3.3): `@noble/post-quantum` 0.7.1 (MIT) matched the same vectors,
  deterministic encapsulation included, and agreed with Node on 200 of 200 exchanges. It costs
  16.8 KB gzipped and 0.6 ms per encapsulation in desktop Chromium. It is **four packages, not
  one** (it pulls `@noble/curves`, `@noble/hashes` and `@noble/ciphers`), and it is **not
  independently audited** and **not constant-time**.
- **No full HPKE vector exists for the chosen suite** (spike §3.4): the HPKE-PQ vectors carry
  `0x647a` only with ChaCha20-Poly1305.

### What "quantum-safe" means here, and what it does not

The owner asked for this to be said plainly (D-9, iOS ruling). **Once phase 2 (D-7) is on, and a
device holds the hybrid mark (D-5):**

| Covered against "record now, decrypt later" | **Not** covered |
|---|---|
| Every sealed request and its reply, on every path, the Cloudflare edge included: account security, sync, AI jobs and keys, moderation, the Operate area (ADR 0047 D-7) | **TLS on iOS before 26**: to the hosted box, Funnel and `tailscale serve`. The app keeps iOS 17 as its floor (owner, 2026-12-07) |
| Everything at rest: 256-bit symmetric | **Room sockets** (ADR 0047 D-14 Q5 left them unsealed): live race state, and the Discord voice link said in a room's welcome. Through Cloudflare the edge reads them in clear today; elsewhere they are as their TLS |
| TLS where both ends offer X25519MLKEM768: the hosted box, Funnel and `tailscale serve` to Android and iOS 26 clients | **Unsealed routes** (ADR 0047 D-7 leaves them in plaintext under TLS): as their TLS |
| | **A device still on `v: 1`**: an app older than the build, or a device in the window D-5 closes |
| | **Paths the program does not end**: the model provider, S3-compatible storage, SMTP, the device's tile, terrain and routing hosts, Discord's own voice, the tailnet's WireGuard below 1.106 at either end ([#3914](https://github.com/openzigs/onyourleft/issues/3914)). Each is as its far end |
| | **Signatures over time**: a signed activity record stops proving its author once a quantum computer exists (D-8) |

"Quantum-safe" in the app's or the documentation's words means the left column, and nothing in the
right column may be described as quantum-safe.

## Decision

### D-1 — A second sealed suite: X-Wing, HKDF-SHA256, AES-256-GCM, mode `base`

**A sealed message may also be HPKE with KEM `0x647a` (MLKEM768-X25519, X-Wing), KDF `0x0001`
(HKDF-SHA256) and AEAD `0x0002` (AES-256-GCM), in `mode_base`: suite `0x647a / 0x0001 / 0x0002`.**
ADR 0047's suite (`0x0020 / 0x0001 / 0x0001`) stays beside it until D-7's last phase.

- **X-Wing** because it stays secure if **either** ML-KEM-768 or X25519 does, it is the one hybrid
  codepoint Node, Go, Apple and the library all name, and Node 26 has it natively on the instance.
  The construction is specified by **both** `draft-connolly-cfrg-xwing-kem` and
  `draft-irtf-cfrg-concrete-hybrid-kems`; the build cites both and is gated on both (D-3 item 1).
- **The key schedule and ADR 0047 D-2's reply derivation are unchanged, but the reply's `Export`
  length becomes 32**, the new AEAD's `Nk`. The new suite's `suite_id` differs in its KEM and AEAD
  bytes, so its keys are separate from the old suite's by construction. HPKE `info` becomes
  `"oyl-sealed-v2"`, *the author's choice*, so that nothing derived under one suite is ever
  mistaken for the other's by a reader of the code.
- **AES-256-GCM** (owner, Q3). ML-KEM-768 is a **NIST category 3** KEM, a category NIST defines by
  the cost of an AES-192 key search, so AES-128-GCM would sit below the KEM; AES-256-GCM does not,
  and it is the AEAD of Apple's X-Wing HPKE suite. It is in every WebCrypto, so it needs no library.
  ADR 0047's suite keeps AES-128-GCM, which matches X25519.

**Rejected** (spike §5): ML-KEM-768 alone (`0x0041`), which gives up the classical hedge for a
32-byte saving; MLKEM768-P256 and MLKEM1024-P384, which buy nothing X25519 lacks and are marked
experimental in Node 26; a combiner of our own over today's DHKEM and a separate ML-KEM, which no
vector could gate; HPKE `psk` mode, which needs a per-device secret delivered where the edge
cannot see it, as ADR 0047 D-1 already said; and keeping AES-128-GCM (the first draft's choice,
overruled in Q3).

### D-2 — The instance gets X-Wing from Node's WebCrypto, and the device from one library

**On the instance**: WebCrypto `MLKEM768-X25519`, as `crypto.subtle`, in the same file as today's
X25519 (`apps/instance/src/auth/crypto.ts`), so ADR 0047 D-3's no-`node:crypto` rule holds. Node's
documentation marks it *"Stability 1.1 – active development"* and requires OpenSSL 3.5. **The
instance checks at start that the algorithm is there.** An instance that has never made a hybrid
key and lacks it serves no hybrid statement and goes on sealing classically, with a log line naming
the reason. ⚠️ **An instance that already holds a hybrid key and lacks the algorithm refuses to
start**, naming the reason, rather than degrading: devices that hold the mark (D-5) would refuse to
seal to it anyway, and a box that starts and then fails every sealed request is harder to diagnose
than one that does not start. The way out is the operator's: restore a Node with OpenSSL 3.5 or
later. *The author's choice*, answering the code review.

**On the device**: **`@noble/post-quantum`'s `ml_kem768_x25519`**, on **every** platform, loaded
only when a sealed request is made. **That is the program's first cryptography dependency**, and
the owner allowed it (Q2) on six conditions, each binding on the build
([#3913](https://github.com/openzigs/onyourleft/issues/3913)):

1. **All four packages** (`@noble/post-quantum`, `@noble/curves`, `@noble/hashes`,
   `@noble/ciphers`) **pinned exactly**, and every bump treated as security-relevant, with the source
   diff read.
2. **Imported only in the one client port file**, enforced by a lint rule, and **never in
   `apps/instance`**, which uses Node.
3. **A test that production encapsulation draws from `crypto.getRandomValues`**, and that two
   encapsulations to the same key differ.
4. **No runtime "use the platform when it has it" branch yet.** Every device uses the library until
   the platforms ship and a later change replaces it whole; two paths chosen at run time would be two
   things to gate and one to forget.
5. **Measured on a phone** (the Android shell and an iOS device) before phase 2 turns it on by
   default.
6. **A removal issue**, filed: [#3916](https://github.com/openzigs/onyourleft/issues/3916).

The reasons it is acceptable at all:

- **The device only encapsulates.** The secret the library handles is the request's ephemeral one,
  used once and dropped (ADR 0047 D-2). The instance's long-lived private key is only ever used by
  Node's native code, on the box. The library's two caveats, *not audited* and *not constant-time*,
  meet a secret that lives for one request on the rider's own phone, where code able to time it
  could read the request anyway.
- **It is checked by the same vectors as Node**, through the same port (D-3), and a cross-check with
  the instance's implementation runs on every test run.
- **It is replaceable without a wire change** ([#3916](https://github.com/openzigs/onyourleft/issues/3916)).

**Rejected**: a Capacitor plugin over CryptoKit (iOS 26 only) and a bundled native library (Android),
which is two native implementations and still leaves the web build needing JavaScript; and
**waiting for the platforms**, which leaves every sealed request through Cloudflare exposed for as
long as that takes, with no date from either engine.

### D-3 — The port grows by the KEM, and the gate checks every step it can

ADR 0047 D-3 gives the port *"six members, and no more"*, and the port's code comment
(`packages/domain/src/hpke/primitives.ts`) says it has *"exactly six members"* and *"must not grow
a seventh"*. This ADR changes that rule, and only by the KEM: **the port gains X-Wing key generation
(instance only), encapsulation and decapsulation**, and HPKE in `packages/domain` takes the KEM
**and the AEAD's `Nk`** as parameters of the suite, rather than assuming DHKEM(X25519) and the
16-byte key `hpke.ts` hard-codes today. The port still hides every platform name, so the names the
platforms use for the same KEM (Node's `MLKEM768-X25519`, Chrome's "X-Wing") never reach
`packages/domain`. Deterministic encapsulation from a given seed is reachable **in tests only**,
behind the `*-testing.ts` convention, as the ephemeral key is today.

**The gate**, which the build ([#3913](https://github.com/openzigs/onyourleft/issues/3913)) owes:

1. **The KEM**: the test vectors of `draft-connolly-cfrg-xwing-kem` (Appendix C) **and** of
   `draft-irtf-cfrg-concrete-hybrid-kems` for its X-Wing instance, through **each** implementation:
   the public key from the seed and the shared secret from the ciphertext, and, where the
   implementation takes a seed, the ciphertext from encapsulation. If the two drafts' vectors ever
   disagree, the build stops and the owner is asked.
2. **A malformed public key is refused**: a 1,216-byte key whose ML-KEM-768 half fails FIPS 203's
   encapsulation-key check (a coefficient not reduced modulo q) is refused by **both**
   implementations, and a device never trusts a statement carrying one. **No X25519 low-order check
   is needed**, unlike DHKEM's all-zero check in RFC 9180: X-Wing's combiner hashes the X25519
   ciphertext and public key with both shared secrets, and its security argument rests on ML-KEM's
   ciphertext alone when X25519 contributes nothing. The test says so, so nobody later adds a check
   that the drafts do not specify.
3. **The key schedule**: the HPKE-PQ vector `0x647a / 0x0001 / 0x0003`, whose `shared_secret`, `key`,
   `base_nonce`, `exporter_secret` and exports `packages/domain` computes with the vector's own
   `suite_id` **and `Nk` 32**, with no ChaCha20 cipher. `key` depends on `Nk` through
   `LabeledExpand`'s length prefix as well as on `suite_id`, so a swap of `suite_id` alone cannot
   reproduce it (the code review's finding). ChaCha20-Poly1305 and AES-256-GCM both have `Nk` 32, so
   this vector exercises the length the new suite uses. There is no full vector for
   `0x647a / 0x0001 / 0x0002` (spike §3.4); if one is published, it joins the gate.
4. **The AEAD**: AES-256-GCM, checked by RFC 9180 Appendix A.6's `encryptions` from that vector's
   own `key` and `base_nonce` (which need no P-521 or SHA-512 on our side), beside A.1 for the old
   suite.
5. **The two sides together**: a device-sealed request opened by the instance's implementation and a
   reply the other way, in one test, with the library and Node's WebCrypto.
6. **Tampering**: a flipped byte of `enc` must make the request fail to open. ML-KEM does not throw
   on a bad ciphertext (implicit rejection, spike §3.1), so this is the AEAD's refusal, and the test
   says so.
7. **No downgrade** (D-5), each rule red under mutation.
8. **Mutation-verified** under `CLAUDE.md` §5: at minimum, the classical KEM id or the AES-128 AEAD
   id in the new suite's `suite_id`, `Nk` 16 in the new suite, the old `info`, an `Export` length of
   16, sealing classically after the mark was set, sealing anything before the probe's answer was
   read (D-5), the card flag ignored, the highest `keyId` kept once rather than per statement purpose
   (D-4), the mark missing from a sealed error reply, and accepting a `v: 2` envelope under a
   classical key, must each turn a test red.

### D-4 — A third instance key, published in a statement old devices skip

- **The instance hybrid encryption key**: an X-Wing key pair, made and rotated **with** the X25519
  encryption key, under the same serial (ADR 0047 D-5), so one rotation makes both. Its private half
  is the 32-byte `raw-seed`, wrapped under AES-256-GCM with a key derived from
  `OYL_INSTANCE_SECRET_KEY` as the others are, under a role of its own so it cannot be unwrapped as
  another role. ⚠️ **The wrap's import format changes for this role**: `apps/instance/src/keys/wrap.ts`
  re-imports a `pkcs8` private key today, and this role re-imports a `raw-seed`.
- **Its statement** is ADR 0047 D-4's with the purpose **`oyl-instance-key-v2`** and one more member,
  `"kem": "MLKEM768-X25519"`; `encryptionKey` is the 1,216-byte public key in hex, and `keyId` is
  the first 8 bytes of SHA-256 over it, as today. It is signed by the same Ed25519 identity key and
  served at `GET /v1/instance/keys` **beside** the classical statement.
- ⚠️ **The no-going-back record is kept per statement purpose.** `judgeInstanceKeys`
  (`packages/domain/src/identity/instance-pin.ts`) keeps one `highestSerial` and one `highestKeyId`
  per instance, and its `notBack` accepts an equal serial only for the same `keyId`. Both keys share
  a serial, so with one record a device that recorded the classical key at serial S would refuse the
  hybrid key at S as going back, and the other way round. **The build keeps the highest serial and
  `keyId` for each purpose**, and D-3 item 8 mutates it. *Answering the code review.*
- **Old devices keep working**: they skip a statement they cannot parse
  (`judgeInstanceKeys`'s `continue`), and `parseInstanceKeyStatement` refuses any purpose but
  `oyl-instance-key-v1`. So they never see the hybrid key and go on sealing `v: 1` to the classical
  one.

### D-5 — Which suite a device uses, and no going back, from the first contact

- **The envelope** is `{ "v": 2, "keyId", "enc", "ct" }` for the new suite, and `v: 1` is unchanged.
  A reply carries the request's `v`. The instance picks the suite by `v` and refuses a `keyId` that
  does not belong to that suite's key with ADR 0047 D-9's plaintext `instance_key_unknown`.
- **The mark.** A device that understands `v: 2` keeps, per pin, a **hybrid-required mark**. While
  the mark is set it **never seals `v: 1` to that instance**: it seals `v: 2` to a trusted hybrid
  statement, and with none (stripped by an edge, expired, or not yet served) it **refuses to seal and
  says why**, as ADR 0047 D-6 refuses a bad key: nothing is sent. The mark is set by any of three
  things, and nothing an edge can write clears it:
  1. **The instance card** (ADR 0047 D-6) gains a **hybrid-required flag**, shown on the card of an
     instance that holds a hybrid key. The card comes from a source the edge cannot write, so **a
     device that pins from a flagged card holds the mark before it sends anything**: registration,
     link, recovery and the first sync are all `v: 2`. A card composed on a device (link screen,
     invite) carries the flag when that device holds the mark. The card's exact form is the build's
     to choose; an app older than the build refuses a card it cannot parse, loudly, which fails
     closed (`parseInstanceCard`'s `fingerprint` problem).
  2. **A verified hybrid statement** under the pinned identity key.
  3. **The in-ciphertext mark**: every sealed reply from an instance that holds a hybrid key says so
     **inside its ciphertext**, **sealed error replies included**, so an edge cannot avoid it by
     provoking an error.
- **An existing pin with no flag and no hybrid statement** (a device pinned before the build, or
  from a card printed before the instance had a hybrid key) **first sends an empty sealed probe**,
  and **nothing else sealed until it has read the reply's mark**. The probe carries no content, so a
  recording of it, `v: 1` or not, gives away nothing. If the reply says the instance holds a hybrid
  key, the device sets the mark and fetches the statements again; if the reply says it does not,
  the device goes on with `v: 1`. A probe with no readable reply (dropped, or a plaintext error the
  edge could have written) sends nothing further.
- **The mark survives a re-pin of the same origin**: a rider who scans a new card for the same
  origin keeps it, so a card printed before the hybrid key existed cannot undo it. The operator's way
  out when a box loses the algorithm is D-2's refusal to start, not a cleared mark.
- **What an edge can still do, stated correctly.** The first draft said a downgrade *"needs a quantum
  computer at the time of the request"*. **That is true of the mark, not of the window before it**:
  without the flag and the probe, an edge that strips the `oyl-instance-key-v2` statements could make
  a new device seal its first requests as `v: 1` and record them. The flag closes that window for
  every device pinned from a current card, and the probe closes it for older pins, at the cost of
  one round trip once per pin. An edge can still **block** the probe or strip every hybrid statement,
  which denies service; it cannot make a marked device seal classically.
- **The instance's side** (*the author's choice*, answering Fable's N7): an instance **refuses `v: 1`
  from a device key that has already sealed `v: 2` to it**, with a sealed error that carries the
  mark. The device is known only after opening (ADR 0047 D-8), so this cannot stop the recording of
  that one request; it turns a forced downgrade into a visible, counted failure rather than a silent
  success, and it covers a device whose client was tampered with or rolled back.

### D-6 — What it costs on the wire and on the box

- **Each request's `enc` grows from 32 to 1,120 bytes** (about 1,494 base64url characters), and ADR
  0047 D-9's outer body limit, which counts the envelope's own fields, grows with it. AES-256-GCM
  has the same 16-byte tag and 12-byte nonce as AES-128-GCM, so `ct` does not grow.
- **Each hybrid statement is about 2.4 KB larger** than a classical one, on `GET /v1/instance/keys`.
- **The instance pays about 32 µs more per sealed request** for the KEM (spike §3.1); AES-256-GCM
  adds four rounds per block over AES-128-GCM, which was not measured and is small beside the KEM at
  a sealed body's size. The device pays one encapsulation, 0.6 ms in desktop Chromium with the library, more
  on a phone (not yet measured, D-2 condition 5).
- **One probe round trip per older pin** (D-5), once.
- **The app grows by about 17 KB gzipped**, loaded only when a sealed request is made.

### D-7 — The rollout, in three phases

1. **Build** ([#3913](https://github.com/openzigs/onyourleft/issues/3913), after acceptance): D-1 to
   D-6, behind the instance's start check. The instance **counts `v: 1` requests by the app version
   they state**, from the first build, so the owner can see when D-7 phase 3 is safe (Q4).
2. **On by default**, after the phone measurement (D-2 condition 5): every instance with
   `OYL_INSTANCE_SECRET_KEY` makes and serves a hybrid key at its next rotation, and every app
   version from the build seals `v: 2`.
3. **Classical refused**: an instance stops accepting `v: 1` by default **only on a later owner
   decision**, once the oldest app version still supported seals `v: 2` (Q4). Until then an old app
   keeps working, classically. **An operator may refuse `v: 1` earlier**, with an operator setting
   (off by default, *the author's choice* of name in the build), for an instance whose riders have
   all updated; a refused `v: 1` request gets ADR 0047 D-9's plaintext error naming the app update.

### D-8 — Signatures move later, on a plan, not in this ADR

Not now: a recording does not expose a signature (Context). The plan, each step a decision of its
own when its trigger arrives. **The owner re-reads this section on 2027-06-07** (Q5), or earlier
if Chromium or WebKit ships ML-DSA in WebCrypto, and records the re-read as a dated amendment.

- **The device key** moves to an **Ed25519 + ML-DSA-65 pair, both signatures required**, when
  Chromium and WebKit ship ML-DSA in WebCrypto. It must stay a non-extractable key (ADR 0014 D-3),
  which a JavaScript ML-DSA cannot be, so it waits for the platform.
- **The instance identity key** may move first, also to an **Ed25519 + ML-DSA-65 pair with both
  signatures required**: a device accepts a statement only when **both** verify, so the pair is as
  strong as the stronger. Node 26 signs ML-DSA-65, and a device only verifies, which needs no
  secret. It is a new pin, so it fits a planned `rotate-identity` (ADR 0047 D-5) and a new card.
- **Signed activity records** (ADR 0019): a record signed only with Ed25519 stops proving its author
  once a quantum computer exists. **It is not re-signed**: ADR 0014 says *"Nothing is silently
  re-signed: re-signing an old ride with a new key would be the device asserting something it did
  not witness"*, and its #881 amendment says *"A record already signed is never re-signed into a
  new version"*. The first draft's re-signing contradicted both and is withdrawn. Instead, **the
  instance adds a detached ML-DSA counter-signature, or a timestamp, over the exact bytes of each
  version 1 record it holds**, attesting only what it witnessed: that it held these bytes, with this
  valid Ed25519 signature, at this time. The record, its version and its signature are untouched,
  and a verifier still checks version 1 as today. Its **own trigger**: it must run **before** a
  cryptographically relevant quantum computer exists, so it is planned at the first of (a) the
  instance identity key's ML-DSA step above, or (b) the 2027-06-07 re-read finding that a credible
  date has moved closer. It needs an ADR of its own, which names its relationship to ADR 0014 and
  ADR 0019.
- **Release, image and APK signatures and passkeys** follow their own tooling, each checked at use.

### D-9 — The owner's questions, answered

| # | Question | Answer |
|---|---|---|
| Q1 | Is X-Wing (MLKEM768-X25519, `0x647a`) the hybrid KEM? | **Yes** (D-1). Cite and gate on both `draft-connolly-cfrg-xwing-kem` and `draft-irtf-cfrg-concrete-hybrid-kems` (D-3 item 1). *Owner: yes, 2026-12-07* |
| Q2 | May the app depend on `@noble/post-quantum` (MIT, not independently audited, not constant-time) for its X-Wing encapsulation, until the web views ship X-Wing in WebCrypto? | **Yes, on six conditions** (D-2): four packages pinned exactly, bumps read as security changes; one port file by lint, none in the instance; a `getRandomValues` test; no platform branch yet; a phone measurement before phase 2; a removal issue ([#3916](https://github.com/openzigs/onyourleft/issues/3916)). *Owner: yes, on these conditions, 2026-12-07* |
| Q3 | Keep AES-128-GCM, or move the new suite to AES-256-GCM? | **AES-256-GCM**, suite `0x647a / 0x0001 / 0x0002`, `Export` length 32 (D-1, D-3). The author had recommended AES-128-GCM; the owner took Fable's recommendation. *Owner: AES-256-GCM, 2026-12-07* |
| Q4 | When does an instance stop accepting classical sealed requests? | **Not now**: by a later owner decision, once the oldest supported app seals `v: 2`. Plus an operator setting to refuse `v: 1` early, and counts of `v: 1` requests by app version (D-7). *Owner: not now, with the setting and the counts, 2026-12-07* |
| Q5 | Start the signature migration now? | **No**. A dated re-read on 2027-06-07 (D-8). Records get an instance ML-DSA counter-signature or timestamp on their own trigger, not re-signing. *Owner: no, with the re-read and the counter-signature, 2026-12-07* |
| Q6 | File the two smaller follow-ups the inventory found? | **Yes**: the tailscale bump to 1.106 or later, noting the rider's client must be 1.106 or later too ([#3914](https://github.com/openzigs/onyourleft/issues/3914)), and the `cloudflared` post-quantum default check ([#3915](https://github.com/openzigs/onyourleft/issues/3915)). *Owner: yes, 2026-12-07* |
| iOS | iOS 17 and 18 negotiate only classical TLS. Raise the floor to 26? | **No: keep iOS 17 and later**, and say plainly what "quantum-safe" covers (Context). *Owner: keep iOS 17+, document it, 2026-12-07* |

## Consequences

### What this enables

- **A sealed request recorded through Cloudflare's edge stays sealed** against a future quantum
  computer, unless both ML-KEM-768 and X25519 fall, from a marked device's first request.
- On the hosted box and the tailnet, it adds a post-quantum layer that does not depend on the
  client offering the hybrid TLS group, which matters most on iOS 17 and 18.
- Old apps and old instances keep working, classically, through phase 2.

### What this costs, stated plainly

- **The program's first cryptography dependency**, four packages, in the app, unaudited, until the
  platforms catch up ([#3916](https://github.com/openzigs/onyourleft/issues/3916)).
- **A suite whose X-Wing drafts are not yet RFCs.** Its codepoint is registered, and the gate pins
  the vectors of both drafts; if either changes them, the build changes with it.
- **A gate with steps checked in pieces** (D-3 items 3 and 4), because no full vector exists for
  the suite.
- **About 1.1 KB more per request**, 2.4 KB more per statement, 32 µs more per request on the box,
  17 KB more in the app, and one probe round trip per older pin.
- **A second key to rotate, wrap, back up and restore**, though always with the first, and **a box
  that will not start** if it loses the algorithm after making a hybrid key.
- **A card old apps cannot read** once it carries the flag.
- **Not everything is quantum-safe**: the right-hand column of the Context table stays as it is.

### Constraints this places on other work

- A new sealed route needs nothing new: the suite is below the route table.
- **No code may seal classically to an instance once the device holds the mark**, and **no code may
  seal anything to an unmarked older pin before the probe's answer is read** (D-5).
- **The port's KEM members are the only way into X-Wing**, and no file outside the client port file
  may import the library; `apps/instance` never does (D-2 condition 2).
- **Nothing calls a path in the Context table's right column quantum-safe**, in the app, the guide
  or a release note.
- Until it is accepted, ADR 0047 stands unchanged.
