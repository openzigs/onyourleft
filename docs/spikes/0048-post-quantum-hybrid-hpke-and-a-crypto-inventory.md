# Spike 0048: A post-quantum hybrid for sealed requests, and a crypto inventory

- **Date measured**: **2026-12-07.** Every figure in §3 was produced on that day, on one arm64
  development laptop, by the probes in Appendix A. Every other claim was read on that day, from the
  source named beside it
- **Issue**: [#3903](https://github.com/openzigs/onyourleft/issues/3903). Parent
  [#3504](https://github.com/openzigs/onyourleft/issues/3504). The owner asked for quantum-safe
  encryption on 2026-12-07
- **What it feeds**: [ADR 0109](../adr/0109-a-post-quantum-hybrid-kem-for-sealed-requests.md),
  **Accepted on 2026-12-07** on the owner's rulings of that day, which this spike's §6
  recommendation is written up as
- **Status of this document**: a **spike write-up**. It decides nothing. ADR 0109 records the
  owner's decision, and nothing is built until its build issue,
  [#3913](https://github.com/openzigs/onyourleft/issues/3913)
- **Revised 2026-12-07**, the same day, after a security review of the first draft and the owner's
  answers to ADR 0109's questions (comment on #3903): §2.2 gained six rows and the iOS 17–18
  caveat, §4 names both X-Wing drafts, and §6 follows the answers (AES-256-GCM, no platform branch,
  records counter-signed rather than re-signed). No figure in §3 changed

> ## ⚠️ What this does NOT do
>
> **No phone was measured.** The Android figures come from the desktop Chromium that Playwright pins
> (153.0.8010.12), which shares its WebCrypto with the Android System WebView of the same milestone,
> and nothing here was run inside the Capacitor shell. **The iOS web view was not measured at all**:
> no WebKit build is installed here and no device was used. §4 says what was read about it instead.
>
> **No live TLS handshake was captured.** What the hosted box, Cloudflare's edge, `cloudflared` and
> Tailscale negotiate is read from their documentation and the versions this repository pins, not
> observed. The hosted box was not touched.
>
> **No code in this repository changed.** The probes ran from a scratch directory against Node 26
> and an isolated install of `@noble/post-quantum`; nothing was added to a `package.json`.

## 1. The question

Sealed requests ([ADR 0047](../adr/0047-end-to-end-encryption-between-the-app-and-its-instance.md),
`POST /v1/sealed`) are HPKE (RFC 9180) with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-128-GCM,
inside TLS. A reply's keys are exported from the request's own context (ADR 0047 D-2), so a reply is
exactly as strong as the request it answers.

On the hosted instance TLS ends on the box ([ADR 0105](../adr/0105-a-project-run-hosted-instance-as-an-optional-service.md)
D-2.3), so a hybrid post-quantum TLS handshake protects the whole request there. **A home instance
behind a Cloudflare tunnel relies on HPKE alone against the edge**, because the edge ends TLS by
design (ADR 0047 D-11). That HPKE layer is classical today: whoever records a sealed request now
(the edge, anyone who reaches its logs, or anyone on a path where the TLS layer is classical too)
can decrypt it once a cryptographically relevant quantum computer exists. This is "harvest now,
decrypt later". Signatures are not exposed in the same way: a forged signature needs the quantum
computer at the time of the attack.

#3903 asks for four things, answered here in turn: a crypto inventory (§2), the options for a
hybrid HPKE KEM and where each is available (§3, §4, §5), a recommendation with its cost, risk and
signature plan (§6), and an ADR draft (ADR 0109).

## 2. The crypto inventory

Every algorithm the program and its deployments use, read from the code and deploy files on `main`
at `474aa7db2`. **"Exposed later"** means a recording made today can be read once a quantum computer
exists. Symmetric ciphers with 256-bit keys and SHA-256 are not exposed: Grover's search at most
halves their strength, and NIST defines its lowest post-quantum security category by the cost of an
AES-128 key search.

### 2.1 What the program itself does

| Where | Algorithm | What it protects | Exposed later? |
|---|---|---|---|
| Sealed requests and their replies, `packages/domain/src/hpke/hpke.ts`, `packages/domain/src/sealed/sealed.ts` | HPKE `0x0020/0x0001/0x0001`: DHKEM(X25519), HKDF-SHA256, AES-128-GCM, mode `base`. Primitives: `packages/store/src/hpke-web-crypto.ts` (client), `apps/instance/src/auth/crypto.ts` (instance) | Account security, sync, AI jobs and keys, moderation, the Operate area (ADR 0047 D-7 and its amendments) | **Yes.** The X25519 key exchange is the one classical secret. Through a Cloudflare tunnel it is the only layer against the edge |
| The instance encryption key, `apps/instance/src/keys/` | X25519, rotated (ADR 0047 D-5) | The HPKE recipient key above | **Yes**, as the row above |
| The instance identity key | Ed25519 (ADR 0047 D-4) | Signs encryption-key statements and identity rotations a device pins | No: a signature. Forging one needs the quantum computer when the device checks it |
| The device key, `packages/store/src/identity.ts` | Ed25519, a non-extractable WebCrypto key ([ADR 0014](../adr/0014-portable-identity.md) D-2, D-3) | Sign-in, sealed-request statements, signed activity records ([ADR 0019](../adr/0019-signed-records-in-an-export.md)) | No for sign-in. ⚠️ **A signed activity record in an export is long-lived**: once a quantum computer exists, an old record's signature no longer proves who made it (§6.4) |
| Wrapping the instance's private keys, `apps/instance/src/keys/wrap.ts` | HKDF-SHA256 from `OYL_INSTANCE_SECRET_KEY`, then AES-256-GCM | Both private keys at rest | No |
| The hosted model key, `apps/instance/src/analysis/hosted-key.ts` | AES-256-GCM | A pasted model key at rest | No |
| Session tokens | Random bearer tokens, stored as SHA-256 | Sessions | No |
| Admin passkeys, `apps/instance/src/admin/webauthn.ts` | WebAuthn: Ed25519 (`-8`) or ES256 (`-7`) | The owner's admin sign-in (ADR 0069) | No: a signature checked at sign-in |
| Blob uploads, `apps/instance/src/blob/s3-signature.ts` | AWS SigV4: HMAC-SHA256 | Requests to S3-compatible storage | No |
| Content addressing (`sync.ts`, `blob-store.ts`, `rooms/share.ts`, `corridor-source.ts`, `transfer/browser.ts`, `setup.ts`) | SHA-256 | Integrity and names, not secrecy | No |
| The side-camera link, `apps/web/src/camera/side-link*.ts` | WebRTC DTLS (classical ECDHE), no ICE server, LAN only, plus a one-time 32-byte secret in the QR code | Pose frames between two of the rider's devices | Yes in principle, but only to a recording made on the rider's own LAN |
| Room sockets | TLS only: ADR 0047 D-14 Q5 left them unsealed | Live race state, and a room's Discord voice link in its welcome | Through a Cloudflare tunnel the edge already reads them in clear. Elsewhere, as their TLS, which is **classical on iOS 17 and 18** (§2.2) |
| Unsealed routes | TLS only: the routes ADR 0047 D-7 leaves in plaintext | Whatever each carries | As their TLS, which is **classical on iOS 17 and 18** |

### 2.2 The transports and the operations around the program

| Where | Algorithm, as pinned or documented | Exposed later? |
|---|---|---|
| **TLS to the hosted box**: Caddy `2.11.9` (`apps/instance/deploy/vps/compose.yaml`), Go's `crypto/tls` | Go offers X25519MLKEM768 by default since Go 1.24, and Caddy since 2.10.0 (Cloudflare's PQC support table; Go's `crypto/tls` defaults). Certificates are ECDSA or RSA signatures. **Not observed in a handshake** | No when the client offers the hybrid group, which current Chromium (on by default since Chrome 131, by Cloudflare's PQC support table) and iOS 26 (Apple support article 122756) do. ⚠️ **Yes on iOS 17 and 18**: the app's iOS deployment target is 17.0 (`apps/mobile/ios/App/App.xcodeproj`), and only iOS 26 offers the hybrid group, so the handshake there is classical |
| **TLS to Cloudflare's edge** (a home instance through `cloudflared`) | Cloudflare offers X25519MLKEM768 to clients. **The edge ends TLS** and sees each request as HTTP | The TLS leg is covered. **What the edge sees is protected only by HPKE**, which is the subject of this spike |
| **`cloudflared` to the edge**: `cloudflare/cloudflared:2026.11.2` (`apps/instance/deploy/home/compose.yaml`) | Cloudflare's docs say tunnels use X25519MLKEM768. The release that made it the default was **not confirmed** | Probably not. Not confirmed |
| **The tailnet** (`tailscale serve`, ADR 0079 D-2): `tailscale/tailscale:v1.104.7` in the home compose file | WireGuard: Curve25519, ChaCha20-Poly1305. Tailscale v1.106 (2026-12-03) adds an ML-KEM-768 hybrid to the handshake **only when both ends run 1.106 or later**. TLS inside it ends in `tailscaled` (Go TLS) | **Yes for the WireGuard layer at v1.104.7**, and below 1.106 at the rider's end too. The TLS inside it is hybrid when the client offers it, so **classical on iOS 17 and 18** |
| **Funnel** (ADR 0079 D-3) | TLS ends on the node in `tailscaled`; relays forward ciphertext | As its TLS: hybrid when the client offers it, so **classical on iOS 17 and 18** |
| **SSH to the hosted box**: Ubuntu LTS's OpenSSH, tailnet only (`apps/instance/deploy/vps/bootstrap.sh`) | OpenSSH has offered a hybrid key exchange by default since 9.0 (`sntrup761x25519-sha512`) and made `mlkem768x25519-sha256` the default in 10.0 (2025-04-09). The Ubuntu release, and so the OpenSSH version, is not pinned. Host and user keys sign | No on any OpenSSH from 9.0. It runs inside WireGuard as well |
| **Off-box backups**: restic to Backblaze B2 (`apps/instance/deploy/vps/restic.sh`) | restic: AES-256 in counter mode with Poly1305-AES, keyed from the repository password through scrypt. Uploaded over the provider's TLS | No at rest. Transport as the provider's TLS |
| **The deploy's release key**: an owner OpenPGP key, checked by `git verify-tag` (`apps/instance/deploy/vps/oyl-release.sh`) | OpenPGP signature; the key's algorithm is the owner's choice and is not recorded in the repository | No: checked at deploy time |
| **Base images**: Docker Hardened Images, verified with `cosign` (`scripts/verify-dhi-image.sh`) | Sigstore signatures | No: checked when pulled |
| **The Android release**: APK signing through `apksigner` (`.github/workflows/release.yml`); the iOS build is signed by Apple's tooling | Classical signatures | No: checked at install |
| **The apt repositories** the hosted box adds (Docker, Tailscale), pinned by fingerprint | OpenPGP signatures | No |
| **Mail** (recovery and confirmation codes): the instance to its SMTP server, through `nodemailer` (`apps/instance/src/mail/smtp-mailer.ts`) | STARTTLS or TLS from Node 26, which offers X25519MLKEM768 by default (below); the server's TLS from there to the rider | A recorded code is single-use and expires, so reading it later gains nothing. The address it went to is not secret from the mail provider in any case |
| **The instance to its model provider** (AI analysis, [ADR 0046](../adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md); `apps/instance/src/analysis/model.ts`), and a side-camera picture sent to a hosted model (`apps/instance/src/camera/hosted-pictures.ts`) | HTTPS from Node 26 | **As the provider's TLS**: hybrid if the provider's endpoint offers X25519MLKEM768, classical if not. The request carries ride data and the rider's prompt, or a picture of the rider. Not the program's to change beyond Node's default |
| **The hosted box's metrics push, alerts and daily ping**: Grafana Alloy (`apps/instance/deploy/vps/alloy/config.alloy`, `remote_write`, image `alloy:1.22.0`), and the host scripts `alerting.sh` installs (`daily-check.sh`, `login-push.sh`, `host-metrics.sh`, through `lib.sh`'s `curl`) to the push-notification topic and the daily ping | Alloy: Go's TLS, which offers X25519MLKEM768 by default since Go 1.24; the Go version in that image was not checked. The scripts: the host's `curl` and its OpenSSL, whose version follows the unpinned Ubuntu release | As the far end's TLS, and **not confirmed** for either. What is sent is host metrics, login notices and a liveness ping: no rider content |
| **The instance to S3-compatible blob storage** (`apps/instance/src/blob/`) | HTTPS from Node 26, SigV4 inside | As the storage provider's TLS. What is uploaded is whatever the blob store holds |
| **The device to its map tile, terrain and routing hosts** ([ADR 0010](../adr/0010-map-tiles-and-routing.md)) | The web view's TLS | As the host's TLS and the web view's: hybrid on Android and iOS 26 where the host offers it, **classical on iOS 17 and 18**. Which tiles and routes a rider asks for reveals where they ride, a `SECURITY.md` location class |
| **The Discord voice link** (#875; `apps/instance/src/voice/`) | The instance calls Discord's API over Node 26's TLS with a bot token; riders' voice runs in Discord's own clients under Discord's protocol | The invite travels in a room welcome (§2.1, room sockets). The voice itself is Discord's, not the program's, and is outside anything this spike or ADR 0109 can cover |

**Node 26's outbound TLS**: Node 26 bundles OpenSSL 3.5, whose default key-exchange group list puts
`X25519MLKEM768` first, so every outbound TLS connection the instance makes (the last four rows)
**offers** the hybrid group with no setting. Whether it is **negotiated** depends on the far end.
**Observed** on 2026-12-07, for the second revision: a TLS client on Node 26.13.0 (OpenSSL 3.5.9)
connecting to a local socket sent a ClientHello whose `supported_groups` list `0x11ec`
(X25519MLKEM768) first, then `0x001d` (X25519), and whose `key_share` carries a 1,216-byte
`0x11ec` share beside a 32-byte X25519 one (Appendix A).

**What the inventory says**: on today's paths, **one secret is exposed later that the program
cannot cover by any setting: the X25519 key exchange inside HPKE, on a home instance reached
through Cloudflare.** Everything at rest is 256-bit symmetric, and the signatures are not exposed to
a recording. **Every other path is TLS, and as post-quantum as its two ends.** Two of those gaps
are wide: **on iOS 17 and 18 every TLS the app makes is classical**, so room sockets and unsealed
routes to the hosted box, Funnel and `tailscale serve` can be recorded there, and so can tile and
routing requests; and the paths the instance opens to third parties (model provider, storage,
mail) are as the third party's TLS. The tailnet's WireGuard layer below 1.106 is a smaller gap,
because TLS runs inside it. ADR 0109's Context states which of these its sealed suite covers and
which it does not.

## 3. What was measured

### 3.1 Node 26, the instance's runtime

Node **26.13.0** with its bundled OpenSSL **3.5.9** (the instance image is
`ghcr.io/openzigs/dhi/node:26.14.0`, `apps/instance/Dockerfile`):

| Probe | Result |
|---|---|
| `node:crypto` `generateKeyPairSync('ml-kem-768')`, `encapsulate`, `decapsulate` | Works. Ciphertext 1,088 B, shared secret 32 B, the two sides agree |
| WebCrypto `ML-KEM-768`: `generateKey`, `encapsulateBits`, `decapsulateBits` | Works. Raw public key 1,184 B, ciphertext 1,088 B, secret 32 B |
| WebCrypto **`MLKEM768-X25519`** (added in v26.10.0) | Works. Public key **1,216 B**, ciphertext **1,120 B**, secret 32 B, private key exported as a **32-byte `raw-seed`** |
| The same, against **the X-Wing draft's own test vectors** (draft-connolly-cfrg-xwing-kem-11, Appendix C, three vectors): the public key from the seed, and `decapsulateBits` of the vector's ciphertext | **3 of 3 match**, public key and shared secret |
| The same with one byte of the ciphertext flipped | All 3 shared secrets **differ, and nothing throws**: ML-KEM's implicit rejection returns a wrong secret, so a tampered request fails at the AEAD, not at the KEM |
| The same with one byte of the seed flipped | All 3 public keys and shared secrets differ. Together with the row above, the probe is shown able to fail |
| WebCrypto name `X-Wing` | `NotSupportedError`. Node names it `MLKEM768-X25519` |
| WebCrypto `ML-DSA-65` | Works; a signature is 3,309 B |
| WebCrypto `SHA3-256`, `ChaCha20-Poly1305` | Work |
| `ExperimentalWarning` printed | For `SHA3-256`, `cSHAKE256`, `MLKEM768-P256` and `MLKEM1024-P384`; **not** for `ML-KEM-768`, `ML-DSA-65`, `ChaCha20-Poly1305` or `MLKEM768-X25519`. Node's documentation marks the whole "Modern Algorithms" section **Stability 1.1, active development**, and every ML-KEM algorithm as needing OpenSSL 3.5 or later |

Cost on the instance, 2,000 operations each after 50 to warm up, WebCrypto, one process:

| Operation | µs per operation |
|---|---|
| X25519 `deriveBits` (today's `Decap`: one Diffie–Hellman) | 26 |
| X25519 `generateKey` (part of today's `Encap`) | 24 |
| `MLKEM768-X25519` `encapsulateBits` | 69 |
| `MLKEM768-X25519` `decapsulateBits` (the hybrid `Decap`) | 58 |

The hybrid `Decap` costs the instance about 32 µs more per sealed request than today's.

### 3.2 Chromium, standing in for the Android System WebView

Playwright's pinned Chromium **153.0.8010.12**, headless, on an `https:` origin (WebCrypto needs a
secure context):

| Probe | Result |
|---|---|
| `X25519` | Works |
| `ML-KEM-768`, `ML-DSA-65`, `SHA3-256`, `ChaCha20-Poly1305` | `NotSupportedError: Algorithm: Unrecognized name` |
| `crypto.subtle.encapsulateBits` | `undefined` |

So **no shipped Chromium WebCrypto has ML-KEM or X-Wing** without a flag or an origin trial (§4).

### 3.3 `@noble/post-quantum`, the audited-library candidate

`@noble/post-quantum` **0.7.1** (MIT, published 2026-08-27), installed alone in a scratch directory
with `--ignore-scripts`; it pulls `@noble/curves`, `@noble/hashes` and `@noble/ciphers` 2.4.0, all
MIT. Its export `ml_kem768_x25519` is X-Wing:

| Probe | Result |
|---|---|
| X-Wing draft vectors (the same three): `keygen(seed)`, **`encapsulate(pk, eseed)`** (deterministic, so the ciphertext itself is checked), `decapsulate(ct, seed)` | **3 of 3 match** on the public key, the ciphertext, and both shared secrets |
| 200 fresh key pairs made by **Node's** WebCrypto, each encapsulated to by **noble**, each decapsulated by **Node** | **200 of 200** shared secrets equal |
| `encapsulate` in Chromium 153 (300 operations after 20 to warm up) | **0.60 ms** per operation |
| The bundle that imports `ml_kem768_x25519` alone, built by rolldown 1.2.13 and minified | 46,612 B, **16,807 B gzipped** |

The library's own README, read on 2026-12-07: *"The library has not been independently audited
yet"*, a maintainers' self-audit of 0.6.1 in April 2026, an ACVP reproducibility study of 0.7.0
(*"not an audit"*), and *"This pure JavaScript implementation does not claim constant-time
execution."*

### 3.4 The HPKE-PQ test vectors

`test-vectors.json` from [hpkewg/hpke-pq](https://github.com/hpkewg/hpke-pq), fetched on 2026-12-07,
holds 13 vectors. **Every one is `mode_base`, and KEM `0x647a` appears only with AEAD `0x0003`
(ChaCha20-Poly1305)**, once with HKDF-SHA256 (`0x0001`) and once with SHAKE256 (`0x0011`). There is
**no vector for `0x647a` with either AES-GCM** (`0x0001` or `0x0002`); ADR 0109 chose
`0x647a / 0x0001 / 0x0002`. What that costs the gate
is in §6.2.

## 4. What was read about the platforms

| Platform | X-Wing or ML-KEM, read 2026-12-07 | Source |
|---|---|---|
| **Node 26** | Yes: `ML-KEM-*` since v24.7.0, the hybrid KEMs since **v26.10.0**, both needing OpenSSL 3.5. Measured in §3.1 | Node `webcrypto.md` history table |
| **Chromium / Android System WebView** | **Not shipped.** An origin trial, *"Algorithm Updates in WebCrypto"*, covering ML-KEM-768 and -1024, ML-DSA, ChaCha20-Poly1305 **and X-Wing**, runs from **Chrome 151 to 154** on desktop and Android (blink-dev Intent to Experiment, 2026-06-17); behind the `webcrypto-pqc` flag before that. An origin-trial token is bound to a web origin, so it is not a way for the Capacitor shell's WebView to get the feature | blink-dev threads; §3.2 |
| **iOS / iPadOS WKWebView** | **Unknown, and not measured.** No WebKit commit or Safari release note found that ships ML-KEM in WebCrypto; WebKit's recorded position on the WICG proposal is *"neutral"* | blink-dev Intent to Experiment (other engines' positions) |
| **iOS / iPadOS 26 native** | Yes: **CryptoKit** has `XWingMLKEM768X25519` and the HPKE suite `XWingMLKEM768X25519_SHA256_AES_GCM_256`, which Apple recommends for custom protocols | Apple CryptoKit documentation; WWDC25 session 314 |
| **Android native** | No platform X-Wing or ML-KEM API was found. A native path would bundle its own library | Not confirmed either way |
| **Audited JS libraries** | `@noble/post-quantum` (§3.3): X-Wing, not independently audited. `@hpke/hybridkem-x-wing` 0.7.0 and `@hpke/ml-kem` 0.3.1 (the hpke-js family that ADR 0047 D-3 named as its fallback): their README marks them *"EXPERIMENTAL AND NOT STANDARDIZED"*; no audit found | npm and JSR, read 2026-12-07 |
| **The standards** | `draft-ietf-hpke-pq-05` (2026-07-06, HPKE working group) defines ML-KEM-512/768/1024 (`0x0040`–`0x0042`), MLKEM768-P256 (`0x0050`), MLKEM1024-P384 (`0x0051`) and **MLKEM768-X25519 (`0x647a`)**: `Nenc` 1,120, `Npk` 1,216, `Nsk` 32, `Nsecret` 32. It changes no key schedule, only adds KEMs and SHA-3 KDFs, and the PQ KEMs have no `AuthEncap`, so only `base` and `psk` modes remain. Its §3: implementers *"should generally prefer ML-KEM-768 or ML-KEM-1024, or the PQ/T hybrids"*. IANA's HPKE registry lists `0x647A` as X-Wing; Go's `crypto/hpke` calls `0x647a` *"MLKEM768-X25519 (a.k.a. X-Wing)"*, a SHA3-256 combiner over a 32-byte seed. The X-Wing draft itself (`draft-connolly-cfrg-xwing-kem-11`, 2026-09) is still an individual draft. `draft-irtf-cfrg-concrete-hybrid-kems` (CFRG) specifies the same construction among its concrete hybrid KEMs; it was named by the 2026-12-07 security review and was **not read for this spike**, so ADR 0109 D-3 gates the build on both drafts' vectors | IETF datatracker; IANA; `go.dev/src/crypto/hpke/pq.go` |

## 5. The options

| Option | For | Against |
|---|---|---|
| **A. X-Wing (`0x647a`) as a second HPKE suite**, with HKDF-SHA256 (AES-256-GCM on the owner's answer, §6.1) | Secure if **either** ML-KEM-768 or X25519 holds. One codepoint every implementation above names. Node 26 has it natively, and it matched the draft's vectors. The KEM is the only thing that changes: the key schedule, `Export` and ADR 0047 D-2's reply derivation are untouched | No shipped WebView has it, so the client needs a library until one does (§6.3). `enc` grows from 32 B to 1,120 B and the statement's public key from 32 B to 1,216 B. The X-Wing draft is not yet an RFC |
| B. ML-KEM-768 alone (`0x0041`) | 32 B smaller; Node has it without the hybrid | Gives up the classical hedge for a lattice scheme standardised in 2024. The HPKE-PQ draft lists the hybrids beside it, and Apple and Go chose the hybrid for this use |
| C. MLKEM768-P256 (`0x0050`) | P-256 is in every WebCrypto | It buys nothing X25519 lacks (ADR 0047 D-1's reason again), and Node 26 still marks it experimental |
| D. MLKEM1024-P384 (`0x0051`) | A higher security category | A 1,665 B `enc`, Node 26 marks it experimental, and ML-KEM-768 is already NIST category 3; nothing here asks for category 5 |
| E. Our own combiner: today's DHKEM beside a separate ML-KEM, the two secrets concatenated | Every piece is a primitive | Exactly what the hybrid KEM drafts exist so that nobody writes, and no vector could gate it |
| F. HPKE `psk` mode with a secret shared out of band | No new algorithm | A PSK must reach every device by a channel the edge never sees, per device; one shared by every device is leaked by any of them. ADR 0047 D-1 already rejected it |
| G. Move home instances off Cloudflare (`tailscale serve` or Funnel, ADR 0079) | TLS then ends on the box, and Go's TLS offers the hybrid group | It is the rider's choice of path, not ours; the Cloudflare tunnel stays a supported path, and HPKE is the layer the edge cannot remove |
| H. Wait for the platforms | No dependency | Chrome's origin trial ends at 154 with no ship date; WebKit has none. Every sealed request through Cloudflare stays exposed until then |

## 6. Recommendation

### 6.1 The construction

**Option A**: a second sealed suite, HPKE `mode_base` with **KEM `0x647a` (MLKEM768-X25519, X-Wing),
KDF `0x0001` (HKDF-SHA256), AEAD `0x0002` (AES-256-GCM)**, `0x647a / 0x0001 / 0x0002`, beside ADR
0047's suite until every app version that may still be in use seals with it. The first draft kept
AES-128-GCM and called X-Wing a 128-bit KEM; that was wrong. **ML-KEM-768 is NIST category 3**,
defined by an AES-192 key search, so AES-128-GCM would sit below it. The owner chose AES-256-GCM
(ADR 0109 Q3), which is also Apple's X-Wing HPKE suite's AEAD. The reply's `Export` length becomes
32, the new `Nk`.

The **wire stays backward compatible**, read in the code:

- **Old devices keep working.** A device parses each served statement and skips any it cannot parse
  (`packages/domain/src/identity/instance-pin.ts` §`judgeInstanceKeys`, the `continue` after
  `parseInstanceKeyStatement`), and `parseInstanceKeyStatement` refuses every purpose but
  `oyl-instance-key-v1`. So a new statement purpose for the hybrid key, served beside the classical
  one, is invisible to them, and they go on sealing `v: 1` to the classical key.
- **New devices say which suite they used** with the envelope's `v` (`packages/domain/src/sealed/sealed.ts`
  §`SEALED_VERSION`, which today refuses anything but 1).
- **No downgrade.** A device that has verified a hybrid statement never seals classically to that
  instance again (ADR 0047 D-5's no-going-back rule, applied to the suite). The instance can also
  say inside a sealed reply that it holds a hybrid key, which the edge cannot read or strip today
  without breaking the AEAD. ⚠️ **That mark does not cover the window before the first reply**: an
  edge that strips the hybrid statements from a new device's first fetch could make registration,
  link, recovery and the first sync go out as `v: 1`. ADR 0109 D-5 closes it with a hybrid-required
  flag in the instance card, which the edge cannot write, and an empty sealed probe for pins made
  before the flag existed.

### 6.2 The gate it would need

ADR 0047 D-3's gate rests on RFC 9180 Appendix A.1, which has vectors for exactly its suite. §3.4
shows there is no full vector for `0x647a / 0x0001 / 0x0002`. The gate can still check every step:

1. **The KEM**: the X-Wing draft's Appendix C vectors through each implementation, as §3.1 and
   §3.3 did, including deterministic encapsulation where the implementation allows it.
2. **The key schedule**: the HPKE-PQ vector `0x647a / 0x0001 / 0x0003`. Its `shared_secret`, `key`,
   `base_nonce`, `exporter_secret` and every export are computable by `packages/domain`'s own key
   schedule with the vector's `suite_id` **and its AEAD's `Nk` (32)**, **without a ChaCha20
   cipher**: `key` depends on `Nk` through `LabeledExpand`'s length prefix, and `hpke.ts` hard-codes
   16 today, so `Nk` must become a suite parameter. ChaCha20-Poly1305 and AES-256-GCM share `Nk` 32,
   so the vector exercises the length the chosen suite uses. Only its `encryptions` need ChaCha20,
   and they cannot be checked.
3. **The AEAD**: AES-256-GCM, gated by RFC 9180 A.6's `encryptions` from that vector's own `key` and
   `base_nonce`; A.1 still gates the old suite.
4. **The two sides together**: a client-sealed request opened by the instance's implementation, and
   a reply the other way, as ADR 0047 D-3 item 4 asks today.

### 6.3 Where the client's X-Wing comes from

**Recommended, and allowed by the owner on six conditions** (ADR 0109 D-2): **`@noble/post-quantum`**
on every platform, **with no run-time branch to the platform's WebCrypto** until a later change
replaces it whole ([#3916](https://github.com/openzigs/onyourleft/issues/3916)), pinned exactly
and loaded only when a sealed request is made. Its cost and its risk:

- **A cryptography dependency, the program's first, and four packages, not one**:
  `@noble/post-quantum` with `@noble/curves`, `@noble/hashes` and `@noble/ciphers`. ADR 0014 D-2
  kept the count at zero and ADR 0047 D-3 rejected `@hpke/core` to keep it there. The owner allowed
  it on 2026-12-07 (ADR 0109 Q2).
- **Not independently audited**, and **not constant-time** in JavaScript. The device only ever
  **encapsulates**: the secret the library handles is the per-request ephemeral one, used once and
  dropped (ADR 0047 D-2). The long-lived private key is decapsulated on the instance, by Node's
  native OpenSSL. Timing one encapsulation would need code on the rider's phone, which could read
  the request anyway.
- **About 17 KB gzipped** in the app, and **0.6 ms** per request in Chromium 153 on a laptop. A
  phone will be slower; that was not measured.
- **Rejected for now**: a Capacitor plugin. iOS 26's CryptoKit has X-Wing, but Android has no platform
  API, so Android would need a bundled native library, and the web build would still need JS.

### 6.4 Signatures: Ed25519 to a hybrid with ML-DSA, later

Not now, because a recording does not expose a signature. The plan:

- **The device key waits for the platform.** It must stay a non-extractable WebCrypto key (ADR 0014
  D-3), which a JavaScript ML-DSA cannot be. It moves to an Ed25519 + ML-DSA-65 pair, both
  signatures required, once Chromium (the origin trial includes ML-DSA) and WebKit ship ML-DSA in
  WebCrypto.
- **The instance identity key could move first**, to an Ed25519 + ML-DSA-65 pair with **both
  signatures required**: Node 26 signs ML-DSA-65 (§3.1), and a device only verifies, which holds no
  secret, so a JS verifier would do. A hybrid identity key is a new pin, so it fits a planned
  `rotate-identity` (ADR 0047 D-5).
- **Signed activity records** (ADR 0019): a record signed today stops proving its author once a
  quantum computer exists. The first draft proposed re-signing them with the device's hybrid key;
  that contradicts ADR 0014 (*"Nothing is silently re-signed"*, and its #881 amendment) and is
  withdrawn. The remedy is an **instance ML-DSA counter-signature or timestamp over the exact
  version 1 bytes**, detached, attesting only what the instance held and when, and made **before**
  a quantum computer exists (ADR 0109 D-8).
- **The release, image and APK signatures and passkeys** follow their tooling (OpenPGP, Sigstore,
  Android's and Apple's signing, WebAuthn). Each is checked at use, so none is exposed to a recording.

### 6.5 Two smaller follow-ups the inventory found

Both filed on the owner's answer to ADR 0109 Q6:

- **The home compose file pins `tailscale/tailscale:v1.104.7`.** Tailscale's hybrid WireGuard
  handshake needs 1.106 at both ends, so the rider's own client must be 1.106 or later too. A bump,
  once the release is past the supply-chain age rule:
  [#3914](https://github.com/openzigs/onyourleft/issues/3914).
- **`cloudflared`'s post-quantum default** is not confirmed for the pinned `2026.11.2` (§2.2):
  [#3915](https://github.com/openzigs/onyourleft/issues/3915).

## 7. What was not settled

- **No phone measurement**: Android WebView inside the shell, and anything about WKWebView.
- **Whether WebKit will ship ML-KEM or X-Wing in WebCrypto**, and when.
- **Whether Chromium will ship after the origin trial**, and under which name: Chrome's thread says
  "X-Wing", Node says `MLKEM768-X25519`. The port must hide the name.
- **The X-Wing draft is not an RFC.** Its codepoint `0x647a` is registered with IANA, but its text, and in
  principle its vectors, can still change; only revision 11 was read.
- **No live TLS handshake** with the hosted box, Cloudflare or `cloudflared` was observed.
- **`draft-irtf-cfrg-concrete-hybrid-kems` was not read**, nor its vectors (§4). Node 26's outbound
  offer was observed in a ClientHello (§2.2); what any far end negotiates was not.

## Appendix A — the probes

Every probe ran with Node 26.13.0 from a scratch directory outside the repository. The one that
gates §3.1's central claim, Node's `MLKEM768-X25519` against the X-Wing draft's vectors, is below in
full; the others (the Node and Chromium availability probes, the timing loop, the noble vector and
cross-check, and the bundle measurement) are variations on it and on Playwright's `page.evaluate`.

```js
// node xwing-vectors.mjs draft-connolly-cfrg-xwing-kem-11.txt
// FLIP=ct or FLIP=seed flips one byte first, to show the check can fail.
import { readFileSync } from 'node:fs';
const lines = readFileSync(process.argv[2], 'utf8').split('\n');
const start = lines.findIndex((l) => l.startsWith('Appendix C.  Test vectors'));
const end = lines.findIndex((l, i) => i > start && l.startsWith('Appendix D.'));
const vectors = []; let cur, key;
for (const raw of lines.slice(start + 2, end)) {
  const m = raw.match(/^(seed|sk|pk|eseed|ct|ss)\s*([0-9a-f]*)\s*$/);
  if (m) { if (m[1] === 'seed') vectors.push((cur = {})); key = m[1]; cur[key] = m[2]; continue; }
  const h = raw.match(/^\s+([0-9a-f]+)\s*$/);
  if (h && cur && key) cur[key] += h[1];
}
const hex = (b) => Buffer.from(b).toString('hex');
const s = crypto.subtle, alg = { name: 'MLKEM768-X25519' };
const flip = (h) => { const b = Buffer.from(h, 'hex'); b[0] ^= 1; return b.toString('hex'); };
for (const [i, v] of vectors.entries()) {
  if (process.env.FLIP) v[process.env.FLIP] = flip(v[process.env.FLIP]);
  const priv = await s.importKey('raw-seed', Buffer.from(v.seed, 'hex'), alg, true, ['decapsulateBits']);
  const pub = await s.getPublicKey(priv, ['encapsulateBits']);
  const pk = hex(await s.exportKey('raw-public', pub));
  const ss = hex(await s.decapsulateBits(alg, priv, Buffer.from(v.ct, 'hex')));
  console.log(`vector ${i + 1}: pk ${pk === v.pk ? 'MATCH' : 'DIFFER'}, ss ${ss === v.ss ? 'MATCH' : 'DIFFER'}`);
}
```

The ClientHello capture of §2.2 is a `net` server that reads the first record a `tls.connect`
client sends and lists extensions 10 (`supported_groups`) and 51 (`key_share`). On Node 26.13.0 it
printed `{"supported_groups":["0x11ec","0x001d","0x0017","0x001e","0x0018","0x0019","0x0100","0x0101"],"key_share":["0x11ec:1216","0x001d:32"]}`.

The X-Wing probe's output on 2026-12-07: with no flip, `pk MATCH, ss MATCH` for all three vectors; with
`FLIP=ct`, `pk MATCH, ss DIFFER` for all three; with `FLIP=seed`, `pk DIFFER, ss DIFFER` for all three.

## Follow-up notes

These notes are added after the spike. Each one is dated, and none of them edits a finding above.

### 2026-12-10 — `cloudflared`'s post-quantum default ([#3915](https://github.com/openzigs/onyourleft/issues/3915))

§2.2's row for **`cloudflared` to the edge** said the release that made a post-quantum hybrid the
default was not confirmed. For the pinned `cloudflare/cloudflared:2026.11.2` it is now confirmed:
**the tunnel offers `X25519MLKEM768` first, by default, on both QUIC and HTTP/2.**

- **Read 2026-12-10**, `cloudflared`'s `RELEASE_NOTES`:
  - 2024.1.0, "TUN-7970: Default to enable post quantum encryption for quic transport".
  - 2026.5.0, "TUN-10413: Centralize TLS curve configuration in crypto/ and adopt X25519MLKEM768
    for QUIC/H2".
- **Read 2026-12-10**, the source at tag `2026.11.2`:
  - `crypto/curves.go` has two lists. The default mode, `PostQuantumPrefer` (the zero value in
    `features/features.go`), offers `X25519MLKEM768`, then `P256Kyber768Draft00`, then `CurveP256`.
    `--post-quantum` (`PostQuantumStrict`) drops `CurveP256`.
  - `supervisor/tunnel.go` applies the list before the handshake in both `serveQUIC` and the
    HTTP/2 path.
- **Observed 2026-12-10** with the pinned image on an arm64 development machine, against
  account-less quick tunnels:
  - The default run logged `Tunnel connection curve preferences: [X25519MLKEM768 CurveID(65074)
    CurveP256]` and registered over QUIC.
  - `--post-quantum` runs, which offer no classical group, logged `[X25519MLKEM768
    CurveID(65074)]` and registered over QUIC and over HTTP/2. So Cloudflare's edge completes a
    hybrid handshake on both transports.
  - The group the edge chose was not logged, so it is inferred: it is one of the two hybrid groups,
    and `X25519MLKEM768` is the one offered first.
- **What follows**: no bump and no flag. The compose file leaves `--post-quantum` off, so the
  default list, with `CurveP256` after the hybrid groups, is what runs. The source's own comment on
  that mode is "Prefer post quantum, but fallback if connection cannot be established". Whether a
  failed hybrid handshake makes `cloudflared` try again with a classical group alone was not read.
  The home guide (`docs/self-hosting/home-machine.md`, step 3b) says the same, and
  `apps/instance/src/home-compose.test.ts` fails a pin older than 2026.5.0.
- **Still the subject of ADR 0109, not this note**: what Cloudflare's edge sees in clear.
