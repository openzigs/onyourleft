# ADR 0109: A post-quantum hybrid KEM for sealed requests

- **Status**: **Accepted (2026-12-07)**, by the owner, on the owner's rulings of 2026-12-07 on D-9's
  six questions (comment on [#3903](https://github.com/openzigs/onyourleft/issues/3903)), after four
  Fable 5.2 security reviews of the text, the last of which found it ready. The build is
  [#3913](https://github.com/openzigs/onyourleft/issues/3913)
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
- **Supersedes, in part**:
  [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-1 (a second suite
  beside its one), D-3 (the six-member port and, on the client only, *"there is no new
  dependency"*), D-4 (a third instance key and its statement), D-6 (the card gains a flag), D-8 and
  D-9's list of sessionless inner routes and the routes admitted without a sealed-request statement
  (both gain the probe, D-5) and D-9 (the envelope's `v`, and two new error codes, D-5 and D-7).
  Also [ADR 0014](0014-portable-identity.md) D-2's *"no cryptography dependency"*, for the client's X-Wing
  encapsulation only (Q2, answered yes). ADR 0047 gains a dated `## Amendments` pointer in this pull
  request ([ADR 0013](0013-adr-amendments.md)), and so does ADR 0014, in the same pull request that
  marks this ADR Accepted. No other ADR's body is edited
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
| | **A device still on `v: 1`**: an app older than the build, or an unmarked device in the window D-5 bounds to 48 hours |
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
   implementations that can see it, and a device never trusts a statement carrying one. **This is a
   device-side requirement**: in production Node only decapsulates with the instance's own key, so
   the device's encapsulation is where a public key from a statement is used. The X-Wing draft
   requires only FIPS 203 §7.2's encapsulation-key check and **specifies no X25519 check**, unlike
   DHKEM's all-zero check in RFC 9180. What carries X-Wing's security when X25519 contributes
   nothing is the ML-KEM shared secret, which the combiner hashes with the X25519 shared secret,
   ciphertext and public key. The test says so, so nobody later adds a check the draft does not
   specify.
3. **The key schedule**: the HPKE-PQ vector `0x647a / 0x0001 / 0x0003`, whose `shared_secret`, `key`,
   `base_nonce`, `exporter_secret` and exports `packages/domain` computes with the vector's own
   `suite_id` **and `Nk` 32**, with no ChaCha20 cipher. `key` depends on `Nk` through
   `LabeledExpand`'s length prefix as well as on `suite_id`, so a swap of `suite_id` alone cannot
   reproduce it (the code review's finding). ChaCha20-Poly1305 and AES-256-GCM both have `Nk` 32, so
   this vector exercises the length the new suite uses. There is no published full vector for
   `0x647a / 0x0001 / 0x0002` (spike §3.4); if one is published, it joins the gate.
   **The production suite id is gated on its own**: the build commits **an independent vector for
   `0x647a / 0x0001 / 0x0002`**, generated by Go's `crypto/hpke` or by CryptoKit's
   `XWingMLKEM768X25519_SHA256_AES_GCM_256`, with its provenance (tool, version, date, the
   generating program) beside it, and checks every field of it including `encryptions`. If neither
   can be run, the minimum is a literal test that the suite's `suite_id` is the ten bytes
   `48 50 4b 45 64 7a 00 01 00 02` (`"HPKE"`, KEM, KDF, AEAD), so a wrong id cannot pass because
   the code and the vector share it.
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
   read (D-5), a negative probe answer reused for a higher classical serial, a real request sent
   after a request that had no readable sealed reply (D-5), the probe sent with a session or with a
   reused `enc`, the card flag ignored, the highest `keyId` kept once rather than per statement
   purpose (D-4), the mark missing from a sealed error reply, the tripwire's refusal missing (D-5),
   the "probes only" state not stored with the pin, so that an app restart clears it (D-5 limit 2),
   a hybrid key made without raising the serial (D-4), a probe retried with no back-off (D-5 limit
   3), a probe answer accepted from a plaintext reply (D-5), and accepting a `v: 2` envelope under a
   classical key, must each turn a test red.
9. **Recovering a lost mark through the tripwire**: a device that lost its mark normally recovers
   through the probe (D-5), because an unmarked pin probes before it seals. The tripwire is the path
   when it does not, in the one reachable case: **the restored pin holds a negative probe answer for
   the previous classical serial S**, the instance has since rotated to S+1 and made its hybrid key
   there (D-4), and an edge still serves serial S's last classical statement inside ADR 0047 D-5's
   48 hours. The device's answer for S still holds, so it seals `v: 1` to the S key, receives the
   tripwire's sealed `sealed_downgrade_refused` with the mark inside it, sets the mark, and its next
   request is `v: 2`. One test, end to end.
10. **A pre-build instance**: the probe sent to an instance whose `POST /v1/sealed` dispatch is
    today's (`apps/instance/src/sealed/routes.ts`, which answers an unknown sessionless path with a
    sealed `unauthenticated`) is read as a negative answer for that serial. The device then seals
    `v: 1` and does not probe again before sealing. Mutating the rule so that a sealed reply with no
    mark counts as no reply must turn the test red.

### D-4 — A third instance key, published in a statement old devices skip

- **The instance hybrid encryption key**: an X-Wing key pair, made and rotated **with** the X25519
  encryption key, under the same serial (ADR 0047 D-5), so one rotation makes both. ⚠️ **Making a
  hybrid key always raises the serial**: an instance never adds a hybrid key beside an existing
  classical key at that key's serial. A hybrid key made at start (an instance that has the algorithm
  and finds no hybrid key, Consequences) **is a rotation**, with a new classical key at the new
  serial beside it. D-5's 48-hour bound rests on this, and D-3 item 8 mutates it. Its private half
  is the 32-byte `raw-seed`, wrapped under AES-256-GCM with a key derived from
  `OYL_INSTANCE_SECRET_KEY` as the others are, under a role of its own so it cannot be unwrapped as
  another role. ⚠️ **The wrap's import format changes for this role**:
  `apps/instance/src/keys/wrap.ts` re-imports a `pkcs8` private key today, and this role re-imports
  a `raw-seed`.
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
     to choose. `parseInstanceCard` refuses any other form, so **an app older than the build cannot
     newly pin a flagged card**: it refuses it loudly, which fails closed. **Already-pinned old apps
     keep working**, because they never read the card again.
  2. **A verified hybrid statement** under the pinned identity key.
  3. **The in-ciphertext mark**: every sealed reply from an instance that holds a hybrid key says so
     **inside its ciphertext**, **sealed error replies included**, so an edge cannot avoid it by
     provoking an error.
- **An existing pin with no flag and no hybrid statement** (a device pinned before the build, or
  from a card printed before the instance had a hybrid key) **first sends a sealed probe**, and
  **nothing else sealed until it has read the reply's mark**. If the reply says the instance holds a
  hybrid key, the device sets the mark and fetches the statements again. If it says it does not, the
  device may seal `v: 1`. ⚠️ **A sealed reply opened under the probe's own exported keys that
  carries no mark is a negative answer** for the serial the probe was sealed to, **whatever it
  says**, an error included. That is what an instance older than the build sends: its dispatch
  (`apps/instance/src/sealed/routes.ts`) answers an unknown sessionless path with a sealed
  `unauthenticated`, which has neither `{ hybrid, serial }` nor a mark. An edge cannot forge such a
  reply, because its keys come from the probe's encapsulation (ADR 0047 D-2). A plaintext reply
  still counts as no reply. So an updated app talks to an old instance exactly as before, once a
  probe has answered, and does not probe again before sealing unless D-5's rules below send it back
  to the probe. The device's `v: 1` is **under three limits that bound what an edge gains**:
  - **A negative answer holds only for the classical key serial it was sealed to.** A hybrid key is
    made only by a rotation, which always raises the serial (D-4), so before an unmarked device
    first seals to a classical statement of a **higher** serial it probes again. An edge cannot make
    it skip that probe; it can only keep serving the old serial's last statement, which ADR 0047 D-5
    lets verify for **at most 48 hours** after the rotation (plus the box's clock error).
  - **An unmarked device whose real request gets no readable sealed reply sends only probes** until
    a probe's reply is read. Every sealed reply carries the mark, so an edge that drops replies to
    hide it stops the device's content, not the mark. **This "probes only" state is stored with
    the pin** and survives an app restart, so closing and reopening the app does not clear it.
    The residual leak is exact: **the requests already in flight** when the first reply went
    missing, sent before the device could know, and nothing after them.
  - **A probe with no readable reply** (dropped, or a plaintext error the edge could have written)
    sends nothing further but another probe, **with an exponential back-off that has a cap and
    random jitter**, so devices behind one bucket do not retry in step, and **a retry the rider can
    see and start**: the app says it is waiting for the instance, and a tap sends one probe at once
    and restarts the back-off. The base, the factor and the cap (minutes, not hours) are *the
    author's choice* in the build. Probes share ADR 0047 D-9's sessionless per-address bucket
    (`apps/instance/src/auth/identity.ts`, `sessionlessSealedPerAddress`, 30 a minute, and one
    bucket for every rider when the client-address header is not set), so a retry loop without a
    back-off could starve registration, linking and recovery for everyone behind that bucket.
- **The probe, specified** (it is a new sessionless inner route, so it extends ADR 0047 D-8 and
  D-9; see the header):
  - **A fixed inner path**, `POST /v1/sealed/probe`, with **no body**, and **always sessionless**
    (no `Authorization`, so the AAD's `tokenSha256` is `null` and the probe ties to no session).
  - **No sealed-request statement**, like `recover/email` (ADR 0047 D-8). The inner frame header
    carries `method`, `path`, an **unsigned `issuedAt`**, checked against the same **120 s** window
    and refused `stale_request`, and the **`appVersion`** every sealed request from the build
    carries (D-7). The probe has no other content, and the AEAD binds all four to this `enc`.
  - **A fresh encapsulation on every attempt**: a retry is a new envelope with a new `enc`, never a
    resend of the same bytes, so ADR 0047 D-9's replay record never sees it twice.
  - **The early-refuse setting (D-7) does not refuse a `v: 1` probe**: the probe carries no content,
    and its sealed reply carries the mark, which is how a device still on `v: 1` learns to move.
    Only content-bearing `v: 1` requests are refused.
  - **ADR 0047 D-9's per-client-address rate limit on sessionless sealed requests** applies, counted
    before any decapsulation, and the dispatch admits this path, and only this path, beside the
    named sessionless routes.
  - **The reply** is sealed and holds only `{ "hybrid": true | false, "serial" }`, the classical
    serial it was opened under. **The device accepts a probe answer only from a sealed reply**: a
    plaintext answer, which an edge could write, is treated as no reply. **The plaintext route
    table does not serve `/v1/sealed/probe`**; it exists only as an inner path of `POST /v1/sealed`.
  - **What a later decryption of a `v: 1` probe reveals**: that some device running that app
    version probed this instance at that `issuedAt`, and whether the instance then held a hybrid
    key. No account, device key, session or content: there is none in it.
- **The mark survives a re-pin of the same origin**: a rider who scans a new card for the same
  origin keeps it, so a card printed before the hybrid key existed cannot undo it. The operator's way
  out when a box loses the algorithm is D-2's refusal to start, not a cleared mark.
- **What an edge can still do, stated correctly.** The first draft said a downgrade *"needs a
  quantum computer at the time of the request"*. **That is true of the mark, not of the window
  before it**: without the flag and the probe, an edge that strips the `oyl-instance-key-v2`
  statements could make a new device seal its first requests as `v: 1` and record them. The flag
  closes that window for every device pinned from a current card. **For older pins the probe bounds
  it rather than closes it**: after the instance makes its hybrid key, an unmarked device can seal
  `v: 1` with content for **at most ADR 0047 D-5's 48 hours** (plus the box's clock error) while an
  edge serves the old serial's last classical statement, and then it must probe again. The cost is a
  probe round trip for an older pin whenever these rules send it back to the probe. An edge can
  still **block** the probe or strip every hybrid statement, which denies service; it cannot make a
  marked device seal classically.
- **The instance's side, the tripwire** (*the author's choice*, answering Fable's N7): an instance
  **refuses `v: 1` from a device key that has already sealed `v: 2` to it**, with a new sealed
  error, **`sealed_downgrade_refused`**, that carries the mark. The device is known only after
  opening (ADR 0047 D-8), so this cannot stop the recording of that one request; it turns a forced
  downgrade into a visible, counted failure rather than a silent success, and it covers a device
  whose client was tampered with or rolled back.

### D-6 — What it costs on the wire and on the box

- **Each request's `enc` grows from 32 to 1,120 bytes**, from 43 to about 1,494 base64url
  characters, so **about 1.45 KB more per request** on the wire, and ADR 0047 D-9's outer body
  limit, which counts the envelope's own fields, grows with it. AES-256-GCM has the same 16-byte tag
  and 12-byte nonce as AES-128-GCM, so `ct` does not grow.
- **Each hybrid statement is about 2.4 KB larger** than a classical one, on `GET /v1/instance/keys`.
- **The instance pays about 32 µs more per sealed request** for the KEM (spike §3.1); AES-256-GCM
  adds four rounds per block over AES-128-GCM, which was not measured and is small beside the KEM at
  a sealed body's size. The device pays one encapsulation, 0.6 ms in desktop Chromium with the
  library, more on a phone (not yet measured, D-2 condition 5).
- **A probe round trip for an older pin** whenever D-5's rules send it back to the probe: a higher
  classical serial, a missing sealed reply, or a `sealed_version_refused` (D-7).
- **The app grows by about 17 KB gzipped**, loaded only when a sealed request is made.

### D-7 — The rollout, in three phases

1. **Build** ([#3913](https://github.com/openzigs/onyourleft/issues/3913), after acceptance): D-1 to
   D-6, behind the instance's start check. **No request states an app version today**, so from the
   build on every sealed request carries an **`appVersion`** in its **inner frame header** (beside
   `method`, `path` and `issuedAt`), not in a route body, in `v: 1` and `v: 2` alike, inside the
   AEAD where the edge cannot change it. An instance older than the build ignores a header member it
   does not know (`apps/instance/src/sealed/routes.ts` §`innerHeader` reads named members only), so
   old instances are unaffected. ⚠️ **The sealed-request statement does not cover it**: the device's
   signature is over the statement's own fields, so `appVersion` is bound to the envelope by the
   AEAD alone, which is enough for a count and is not an attestation of anything. ⚠️ **It is
   unauthenticated input** (through the probe, 30 arbitrary values a minute per address), so the
   instance accepts only a **strict grammar**, three dot-separated decimal numbers of at most four
   digits each (at most 14 characters), and keeps at most **64 distinct values** per counting
   period. A value that fails the grammar, or a new value past the cap, is counted as *other*; it
   never refuses the request and is never logged as given. The instance **counts `v: 1` requests by
   that version**, and counts those with none as *older than the build*, which is as far as an old
   app can be told apart, so the owner can see when D-7 phase 3 is safe (Q4). **Probes are not in
   the `v: 1` counts**: they carry no content and every unmarked device sends them, so they are
   counted on their own. **In this phase an instance makes a hybrid key only when its operator
   rotates with the hybrid key asked for** (or turns on the early-refuse setting, phase 3), never by
   itself.
2. **On by default**, after the phone measurement (D-2 condition 5): every instance with
   `OYL_INSTANCE_SECRET_KEY` makes a hybrid key **at its first start in this phase if it has none**
   and has the algorithm, which is a rotation (D-4), and with **every rotation after**, and every
   app version from the build seals `v: 2`. **These are the only triggers for a first hybrid key**:
   in phase 1 the operator's rotation or the early-refuse setting, and from phase 2 the start check.
   Once an instance has a hybrid key, every rotation makes a new one with the classical key, in any
   phase, a restore's closing rotation (Consequences) included.
3. **Classical refused**: an instance stops accepting `v: 1` by default **only on a later owner
   decision**, once the oldest app version still supported seals `v: 2` (Q4). Until then an old app
   keeps working, classically. **An operator may refuse `v: 1` earlier**, with an operator setting
   (off by default, *the author's choice* of name in the build), for an instance whose riders have
   all updated. **The setting requires the instance to hold a hybrid key.** At start, with the
   setting on and no hybrid key, the order is: if the algorithm is present, **make the key first**
   (a rotation, D-4), then start refusing `v: 1`, **every `v: 1` request except the probe**, which
   it still answers, sealed and with the mark (D-5); if it is absent, **refuse to start**, naming
   the reason, because the instance would otherwise refuse every sealed request. A refused `v: 1`
   request gets a **new plaintext error code, `sealed_version_refused`**, added to ADR 0047 D-9's
   list. ⚠️ **It is plaintext, so an edge can write it**, and an app from the build that sealed `v:
   1` is already up to date: such an app **does not tell the rider to update**; it refetches the
   statements and probes (D-5), which either marks it (and it seals `v: 2`) or answers, sealed, that
   the instance has no hybrid key, in which case the code was the edge's and the device goes on
   under D-5's limits. For a `v: 2` request the code cannot be honest, and the app treats it as an
   unexpected error. An app older than the build does not know the code and shows its generic error;
   *"update the app"* is the operator's to say to those riders, because it is the app that would
   need to change.

### D-8 — Signatures move later, on a plan, not in this ADR

Not now: a recording does not expose a signature (Context). The plan, each step a decision of its
own when its trigger arrives. **The owner re-reads this section on 2027-06-07** (Q5: the owner
ruled *"a dated re-read"*; the date is *the author's choice*), or earlier if Chromium or WebKit
ships ML-DSA in WebCrypto, and records the re-read as a dated amendment.

- **The device key** moves to an **Ed25519 + ML-DSA-65 pair, both signatures required**, when
  Chromium and WebKit ship ML-DSA in WebCrypto. It must stay a non-extractable key (ADR 0014 D-3),
  which a JavaScript ML-DSA cannot be, so it waits for the platform. ⚠️ **It meets ADR 0014 D-7**:
  the identity is write-once per athlete, so a new device key cannot simply replace the old one as
  the same identity. The step needs its own ADR, which supersedes D-7 in part or adds the ML-DSA
  half beside the Ed25519 key without changing who the athlete is.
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
  date has moved closer. Trigger (a) has no date of its own, so (b) is the backstop. It needs an
  ADR of its own, which names its relationship to ADR 0014 and ADR 0019. **Its limits**: a
  counter-signature is only as trustworthy as the instance that makes it, and on a self-hosted box
  the rider is usually the operator, so it proves to a third party little more than the rider's own
  word; and **a rider with no instance gets none**, which ADR 0036 D-3 allows because it is a
  property added by the instance, not one taken from the device.
- **Release, image and APK signatures and passkeys** follow their own tooling, each checked at use.

### D-9 — The owner's questions, answered

| # | Question | Answer |
|---|---|---|
| Q1 | Is X-Wing (MLKEM768-X25519, `0x647a`) the hybrid KEM? | **Yes** (D-1). Cite and gate on both `draft-connolly-cfrg-xwing-kem` and `draft-irtf-cfrg-concrete-hybrid-kems` (D-3 item 1). *Owner: yes, 2026-12-07* |
| Q2 | May the app depend on `@noble/post-quantum` (MIT, not independently audited, not constant-time) for its X-Wing encapsulation, until the web views ship X-Wing in WebCrypto? | **Yes, on six conditions** (D-2): four packages pinned exactly, bumps read as security changes; one port file by lint, none in the instance; a `getRandomValues` test; no platform branch yet; a phone measurement before phase 2; a removal issue ([#3916](https://github.com/openzigs/onyourleft/issues/3916)). *Owner: yes, on these conditions, 2026-12-07* |
| Q3 | Keep AES-128-GCM, or move the new suite to AES-256-GCM? | **AES-256-GCM**, suite `0x647a / 0x0001 / 0x0002`, `Export` length 32 (D-1, D-3). The author had recommended AES-128-GCM; the owner took Fable's recommendation. *Owner: AES-256-GCM, 2026-12-07* |
| Q4 | When does an instance stop accepting classical sealed requests? | **Not now**: by a later owner decision, once the oldest supported app seals `v: 2`. Plus an operator setting to refuse `v: 1` early, and counts of `v: 1` requests by app version (D-7). *Owner: not now, with the setting and the counts, 2026-12-07* |
| Q5 | Start the signature migration now? | **No**. A dated re-read, on 2027-06-07 (the date is *the author's choice*; D-8). Records get an instance ML-DSA counter-signature or timestamp on their own trigger, not re-signing. *Owner: no, with the re-read and the counter-signature, 2026-12-07* |
| Q6 | File the two smaller follow-ups the inventory found? | **Yes**: the tailscale bump to 1.106 or later, noting the rider's client must be 1.106 or later too ([#3914](https://github.com/openzigs/onyourleft/issues/3914)), and the `cloudflared` post-quantum default check ([#3915](https://github.com/openzigs/onyourleft/issues/3915)). *Owner: yes, 2026-12-07* |
| iOS | iOS 17 and 18 negotiate only classical TLS. Raise the floor to 26? | **No: keep iOS 17 and later**, and say plainly what "quantum-safe" covers (Context). *Owner: keep iOS 17+, document it, 2026-12-07* |

## Consequences

### What this enables

- **A sealed request recorded through Cloudflare's edge stays sealed** against a future quantum
  computer, unless both ML-KEM-768 and X25519 fall, from a marked device's first request.
- On the hosted box and the tailnet, it adds a post-quantum layer that does not depend on the
  client offering the hybrid TLS group, which matters most on iOS 17 and 18.
- Old apps and old instances keep working, classically, through phase 2. An updated app reaches an
  old instance after a probe whose sealed `unauthenticated` reply counts as a negative answer, and
  does not probe again before sealing unless D-5's rules send it back (D-5).

### What this costs, stated plainly

- **The program's first cryptography dependency**, four packages, in the app, unaudited, until the
  platforms catch up ([#3916](https://github.com/openzigs/onyourleft/issues/3916)).
- **A suite whose X-Wing drafts are not yet RFCs.** Its codepoint is registered, and the gate pins
  the vectors of both drafts; if either changes them, the build changes with it.
- **A gate with steps checked in pieces** (D-3 items 3 and 4), because no full vector exists for
  the suite.
- **About 1.45 KB more per request** in base64url, 2.4 KB more per statement, 32 µs more per request
  on the box, 17 KB more in the app, and a probe round trip for an older pin whenever D-5's rules
  send it back to the probe.
- **A second key to rotate, wrap, back up and restore**, though always with the first, and **a box
  that will not start** if it loses the algorithm after making a hybrid key.
- **A card old apps cannot newly pin** once it carries the flag; already-pinned old apps keep
  working.
- **The tripwire locks out a downgrade.** A rider who reinstalls an app version older than the
  build, or a web build rolled back past it, keeps the same device key but seals `v: 1`, and the
  instance refuses it with `sealed_downgrade_refused` for good. The old app shows its generic
  error. The way out is to update the app; a release rollback past the build has to account for
  it.
- **An instance restored from a backup older than its hybrid key** serves no hybrid statement, and
  every marked device refuses to seal to it. The restored instance no longer knows it had a hybrid
  key, so the triggers are D-7's: **from phase 2**, the start check makes one, and so does ADR 0047
  D-5's closing rotation of `operator restore`; **in phase 1**, where a first hybrid key comes only
  from the operator, the operator rotates at once with the hybrid key asked for. Each is a rotation
  and raises the serial (D-4), so unmarked devices holding a negative answer probe again. The
  tripwire's record of which device keys sealed `v: 2` is lost with the restore, which only weakens
  the tripwire until each device seals `v: 2` again.
- **A device that loses its mark** normally recovers through the probe, and otherwise through the
  tripwire's sealed error, which carries the mark (D-3 item 9).
- **The early-refuse setting's message is not shown by updated apps**, because its code is
  plaintext; riders on old apps see a generic error, and telling them to update is the operator's.
- **Not everything is quantum-safe**: the right-hand column of the Context table stays as it is.

### Constraints this places on other work

- A new sealed route needs nothing new: the suite is below the route table.
- **No code may seal classically to an instance once the device holds the mark**, and **no code may
  seal anything to an unmarked older pin before the probe's answer for that classical serial is
  read** (D-5).
- **The port's KEM members are the only way into X-Wing**, and no file outside the client port file
  may import the library; `apps/instance` never does (D-2 condition 2).
- **Nothing calls a path in the Context table's right column quantum-safe**, in the app, the guide
  or a release note.
- ADR 0047 stands except where the header says this ADR supersedes it in part, and nothing of it is
  built until [#3913](https://github.com/openzigs/onyourleft/issues/3913).

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-23** — **D-2's list is three packages, not four, and D-6's "about 17 KB" is 20.3 KB**
  (the owner's approval of 2026-12-23 on
  [#4735](https://github.com/openzigs/onyourleft/issues/4735)). Both figures were true of
  `@noble/post-quantum` 0.7.1, which the spike measured; the pins moved to 0.8.1 in
  [#4651](https://github.com/openzigs/onyourleft/issues/4651). **The packages:** 0.7.1 declared
  three dependencies, and since 0.8.0 the library declares two, `@noble/curves` and
  `@noble/hashes`. `@noble/ciphers` is no longer one of them, no file of the other three imports
  it, and it was never in what X-Wing loads, so its pin was removed. D-2 condition 1 now binds
  **three packages** (`@noble/post-quantum`, `@noble/curves`, `@noble/hashes`): pinned exactly, and
  every bump still a security change with the source difference read. The Context's "four
  packages, not one", the table's Q2 "four packages pinned exactly" and the Consequences' "The
  program's first cryptography dependency, four packages" read the same way, as three, and the
  removal issue
  ([#3916](https://github.com/openzigs/onyourleft/issues/3916)) lists three. Conditions 2 to 6 are
  as written. **The size:** the chunk loaded on the first sealed request measured 20.3 KB gzipped
  at 0.8.1 (58,405 bytes; 20,289 with `gzip -9`, product build), where the Context says 16.8 KB,
  D-6 "about 17 KB" and the Consequences "17 KB more in the app". It is still loaded only when a
  sealed request is made. The body above is not edited. (#4735)
