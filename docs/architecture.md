# Architecture

The layout of this repository, the boundaries between its components, and the index of decisions
that produced them.

The reasoning lives in the ADRs — this file describes **what** the structure is and **where** each
line falls. [`docs/adr/0005-tech-stack.md`](adr/0005-tech-stack.md) says why.

> **Status: `apps/web`, `packages/domain`, `packages/sensors`, `packages/fit`, `packages/store`
> and `packages/physics` exist.** The first two were created by [#23](https://github.com/openzigs/onyourleft/issues/23)
> with the pnpm workspace, the toolchain, a committed lockfile and the lint-enforced boundaries;
> `packages/sensors` by [#39](https://github.com/openzigs/onyourleft/issues/39) and
> [#40](https://github.com/openzigs/onyourleft/issues/40)–[#44](https://github.com/openzigs/onyourleft/issues/44),
> `packages/fit` by [#107](https://github.com/openzigs/onyourleft/issues/107) and
> [#30](https://github.com/openzigs/onyourleft/issues/30)–[#32](https://github.com/openzigs/onyourleft/issues/32),
> and `packages/store` by [#26](https://github.com/openzigs/onyourleft/issues/26)–[#28](https://github.com/openzigs/onyourleft/issues/28)
> and [#46](https://github.com/openzigs/onyourleft/issues/46), and `packages/physics` by
> [#88](https://github.com/openzigs/onyourleft/issues/88). ⚠️ **`packages/matching` existed
> between [#65](https://github.com/openzigs/onyourleft/issues/65) and
> [#66](https://github.com/openzigs/onyourleft/issues/66) and does not any more** — it was the #65
> spike, and #66 hardened its algorithm into `packages/domain/src/segment/` and deleted it.
> **`apps/mobile`
> ([#85](https://github.com/openzigs/onyourleft/issues/85)) does not exist yet**; it is created by
> the issue that owns its content, using `packages/domain` as the template.
> The layout is fixed here because roughly thirty sub-issues reference it by name, and moving it
> later means touching most of them. The workspace globs (`apps/*`, `packages/*`) and every rule
> below are written against these paths already, so a package arrives inside the rules rather than
> beside them.
>
> Reconciled once, after those branches landed, by
> [#110](https://github.com/openzigs/onyourleft/issues/110) — which exists because three concurrent
> branches editing this paragraph is two rebases and a conflict.

## The shape of the product

**Local-first.** The athlete's own device holds the canonical copy: rides are recorded locally,
stored locally, encoded to FIT and signed with a per-athlete keypair. The signed file plus its signed
summary is the canonical artefact, so an athlete with their files needs no server to have their
history.

**One small instance, self-hostable, later.** It does only the four things a server is genuinely
required for — inbound reachability for clients that cannot listen, indexing, authority for real-time
state, and enforcement of privacy and erasure. Federation between instances is over signed records.
This is Phase 4, [#7](https://github.com/openzigs/onyourleft/issues/7).

**Not peer-to-peer.** A browser cannot be a peer; roughly half of all peer pairs never reach a
direct connection; a commit-reveal anti-cheat scheme has a latency floor set by the slowest rider;
a global leaderboard is a global aggregate and needs an aggregator; and a CRDT/P2P history makes
privacy zones, enforced visibility and account deletion unenforceable by construction. Decided, with
the measurements and their sources, in [ADR 0002](adr/0002-local-first-architecture.md)
([#57](https://github.com/openzigs/onyourleft/issues/57)).

```mermaid
graph TB
    subgraph P1["Phase 1 — one machine, no server, no account"]
        BLE["BLE sensors + trainer"] --> SEN["packages/sensors"]
        SEN --> WEB["apps/web"]
        PHY["packages/physics"] --> WEB
        WEB --> STO["packages/store<br/>(IndexedDB via Dexie)"]
        WEB --> FIT["packages/fit"]
        DOM["packages/domain"] -.used by all.-> WEB
    end
    subgraph P4["Phase 4 — one small self-hostable instance"]
        INST["sync, index, authority, enforcement"]
    end
    STO -. "opt in, signed records (#61)" .-> INST
    MOB["apps/mobile<br/>Capacitor, same web build"] -.Phase 3.-> WEB
    style P3 stroke-dasharray: 5 5
    style MOB stroke-dasharray: 5 5
```

## Layout

```
apps/                 AGPL-3.0-or-later, without exception
  web/                browser client — the Phase 1 product
    src/a11y/           the accessibility gate: rules, per-route audit, contrast (#48)
    src/athlete/        what the rider weighs (#325): the one place a missing mass
                        is substituted, the one place a typed weight becomes a
                        kilogram, and the narrow write that puts it on the
                        athlete row. The mass here is the ATHLETE's — the bicycle
                        is added by src/game/rider.ts and only there
    src/camera/         the camera: its port, its consent and the sign that says it
                        is on (#382). ADR 0029 is the whole of why this is its
                        own directory rather than a sensor channel: a frame is
                        its OWN data class (D-1), it is discarded after it has
                        been looked at unless the rider keeps this ride's (D-2),
                        it is stripped at capture by being re-encoded from raw
                        pixels rather than filtered (D-9), and no message this
                        module produces may carry a frame, a crop, a thumbnail
                        or a locator for one (D-8). The bystander sentence in
                        consent.ts is D-5's, VERBATIM, and consent.test.ts reads
                        the ADR off disk to keep it so. No platform camera type
                        leaves the directory — boundary.test.ts, in the shape
                        packages/sensors states about Web Bluetooth. Since #387
                        it also holds the ONE module in the client permitted a
                        network call — analysis-transport.ts, one picture to a
                        computer of the RIDER's that they configured on their
                        own network and switched on — with the port it
                        implements, the address rule, the answer read as
                        untrusted input, and the deadline in useAnalysis.ts
    src/brand/          the owner's wordmark (the header) and full logo (About),
                        each a light- and a dark-palette picture switched by
                        data-theme, with the words as visually hidden text so
                        the hidden picture takes no name with it (#965). Cut
                        from the owner's CC-BY-4.0 pictures by tools/brand/,
                        which also makes every web and Android icon; the name
                        and the logo are trademarks as well (TRADEMARKS.md).
                        Since #965 the CC-BY section of Credits is no longer
                        empty: it credits the owner for exactly these files,
                        and since #966 for the trainer game's wordmark too —
                        src/game/brand/game-wordmark.png and its realistic
                        KTX2, keyed out of the same sheet by
                        tools/brand/game-wordmark.ts and painted on one board
                        (game/logo-board.ts) on the starting gate
                        (game/gantry.ts) and on a few roadside billboards
                        (game/billboards.ts), in both worlds
    src/credits/        the in-app attribution, generated from ASSETS.toml (#358):
                        the reader for the manifest's own TOML subset, which
                        entries are credited and why, and the one line that
                        inlines the manifest at build time rather than fetching
                        it. ADR 0023 D-3 — for a CC-BY asset this screen is the
                        obligation, not a nicety. Since #597 an Apache-2.0
                        credit is its own section and links the licence text
                        the app ships (public/licences/), and the courtesy
                        section is an allowlist (CC0-1.0) rather than "every
                        licence that is not CC BY".
                        Since #664 it also lists the software the app ships —
                        notices.ts reads third-party-contents.txt, which
                        scripts/check-third-party-notices.mjs generates beside
                        the full document in public/licences/third-party.txt,
                        which notices-document.ts reads into the screen on
                        demand rather than linking (a link left the app in
                        the Android WebView)
    src/design/         design tokens, theme.css and the primitives (#48)
    src/detail/         the ride detail view's data layer (#50): the read budget, the
                        gap-preserving downsampler, the SVG trace, and the
                        privacy-zone trim behind the shared view
    src/library/        the activity library's row model and its port (#62)
    src/map/            the ride map (#63): the basemap configuration and its
                        origin proof, the GeoJSON conversion, the once-per-app
                        protocol registration, and the MapLibre adapter — which
                        is also the one place the tile-parsing worker's URL is
                        set, without which a built map draws no tile at all.
                        Since #578 the style labels places and road names from
                        glyphs the app ships at a RELATIVE `glyphs` URL, so the
                        labels add no origin; the ranges are made by
                        `tools/glyphs/` from a committed Roboto v2.138, the
                        last Apache-2.0 Roboto, and live in `public/glyphs/`
    src/recording/      the composition root: engine + checkpoints + recovery (#46)
    src/routes/         saved routes (#73): the store port, the edit decision and
                        its concurrency token, the shared-route payload, the
                        one wording of what each of the two importers makes,
                        shared by the three screens that say it (#232), and the
                        import form itself (#296) — the one place a rider claims
                        a file is a loop, and the refusal when it is not
    src/routing/        planning a route (#70, #71, #72): the draft and the legs
                        an edit makes stale, undo over whole drafts, the draft
                        kept across a reload, and the elevation profile. The
                        INTERFACE is in packages/domain; there is no engine
                        adapter — docs/agents/route-planning.md section 4i says why
    src/ride/           the live ride screen's state machine and its panels (#49)
    src/shell/          the hash route table, the router hook and AppShell (#48)
    src/support/        browser-capability detection and its notice (#48)
    src/units/          which units a rider reads in (#238): the one place a
                        number becomes a unit, the context a component asks,
                        and the source scan that stops a future screen writing
                        a unit literal by hand. ADR 0020
    src/transfer/       file import and export: the batch importer, the codec's
                        first production caller, the export writer (#51), the
                        distance an imported track derives from its own
                        positions when the file states none (#231), and whether
                        a GPX looked like a course rather than a ride — with the
                        one action that turns it into a route (#232)
    src/views/          one component per route (#48)
  mobile/             Capacitor shell wrapping the same web build (Phase 3)
  instance/           the self-hostable instance server (#767, ADR 0036/0037):
                        a fetch-style handler behind a thin node:http listener,
                        run by Node 26 as TypeScript. See "The instance" below

packages/             Apache-2.0, without exception
  domain/             units, core types, validation, signing, analysis
    recording/          the recording session state machine and the stream merge (#45),
                        and each reading placed on its sensor's clock (#4129)
    routing/            the engine-agnostic routing interface (#70): the named
                        product options a rider chooses, and the one place an
                        engine's numbers are checked before anything believes
                        them
    route/              the route profile (#89): elevation and gradient as a
                        function of distance, the three windows it is built
                        from, and the loop wrap; and since #326 the heading at
                        a distance and the wind resolved against it — the one
                        place a wind vector becomes a headwind, here because
                        `packages/physics` says that resolution needs a course
                        and a compass and it has neither
    trainer/            the gradient setpoint driver (#90): the grade at the
                        rider's position, and whether it is worth a write
    pacer/              the bot pacer's pacing rule and its gap (#92): a target
                        w/kg at a fixed 75 kg, ramped with the gradient
  fit/                FIT / GPX / TCX codec
    src/route/          route import (#89): the #32 decoder composed with the
                        profile, and the refusals a rider can act on
  sensors/            sensor abstraction and BLE transport — BLE only
    src/                the transport-agnostic abstraction; no platform API at all
    protocol/           the GATT profile clients (#41, #42, #43); no platform API either
    web-bluetooth/      the browser transport (#40); the one place a BluetoothDevice exists
  physics/            cycling power/speed model — Martin et al. 1998, as separate terms
                      and, since #487, the coefficient set a ride runs and the
                      race room's plausibility rule (ADR 0028 D-2 rules 1–4)
  protocol/           the race-room wire format (#768): messages, a bounded
                      decoder and the version handshake; no dependency at all
  operate-text/       Operate's wording and pure view models (#2644, ADR 0069
                      D-7): the app's Operate panels and the instance's admin
                      pages draw the same sentences and rows; no dependency
  store/              local activity, stream and recording-checkpoint store

docs/
  architecture.md     this file
  cost-model.md       what "free to the end user" costs and who pays it (#54).
                      Its arithmetic is a gate: `pnpm run check:cost-model`
                      recomputes every figure from the inputs stated beside it
  adr/                numbered architecture decision records
  spikes/             numbered spike write-ups — a dated measurement, not a decision
  validation/         numbered hardware-validation procedures — a script for one
                      afternoon, with its result tables empty until somebody runs it

scripts/              dependency-free repository checks; run on a bare clone

.github/
  workflows/rules.yml runs those checks on every pull request and on main
```

There is deliberately **no `apps/api`** (Phase 1 has no server — owner decision D6), **no `infra/`**
(Phase 1 deploys nothing; deployment is [#17](https://github.com/openzigs/onyourleft/issues/17)), and
**nothing anywhere for ANT+** (owner decision D2).

## Component boundaries

The licence boundary and the dependency boundary are the same line, which is what makes both
checkable.

| Component | Licence | Owns | Must not depend on | Issues |
|---|---|---|---|---|
| `apps/web` | AGPL-3.0-or-later | Routing, screens, design system, accessibility baseline, the live ride screen, file import and export | — | #48–#51 |
| `apps/web` demo build: `demo/`, `src/demo/`, `vite.demo.config.ts` | AGPL-3.0-or-later | The embeddable demo page (epic #1643): its own Vite build into `apps/web/demo/dist/`, `base: './'`, with the realistic world, the licence notices and the map glyphs copied from `public/`, a `<meta>` Content-Security-Policy whose `connect-src` is `'self'` and `blob:` (the page's own in-memory textures, #1683), an inline script allowed only by its build-time hash, `'unsafe-eval'` for the KTX2 transcoder on this page alone (the owner's ruling on #1683), and no service worker or manifest. Since #1651 (ADR 0056), each preset route's map data, baked by `tools/demo/bake-route.ts` (`demo:bake -- --route <id>`) from the owner's GPX through the ride's own corridor read into `demo/dist/routes/`: `<id>.<digest>.bin` (gzip over JSON, the format in `tools/demo/route-bundle.ts`), `routes.json` and `LICENCE-ODbL.txt`, never committed; `tools/demo/demo-routes.ts` keeps them across a demo build and fails it above 8 MiB a route or without the notice. Since #1654, the URL's `autoplay`, `controls` and `units` beside `preset`, `route` and `showcase`, a loading line while the realistic world arrives, and the embedding guide, [`demo-embedding.md`](demo-embedding.md): the files, the snippet, the headers and the sizes. Since #1655, `?render` (the video render's stepped clock, `src/demo/render-clock.ts`) and `demo:video` (`tools/demo/render-video.ts`: Playwright screenshots of the page piped to `ffmpeg`, a tool never shipped), described in [`demo-video.md`](demo-video.md). Since #1932, `demo:release` (`tools/demo/demo-release.ts`) and the by-hand workflow `demo-release.yml` publish each preset route's `.bin`, `routes.json` and `LICENCE-ODbL.txt` as a GitHub release's assets (ADR 0056 D-4.2). Since #2264, the same workflow deploys the demo output to GitHub Pages, at `https://openzigs.github.io/onyourleft/`, where the page's `<meta>` policy is its whole Content-Security-Policy. Since #1945, `src/demo/demo.css` (the demo's own stylesheet, which the rider app never loads): a compact HUD over the world for frames under 27 rem tall, or under 46 rem wide and under 47 rem tall | The trainer-command seam, `packages/sensors/`, `src/ride/trainer.ts`, `src/game/trainer-port.ts`, `src/net/`, `src/instance/`, `src/camera/`, `src/world-data/corridor-source.ts` and `packages/store`'s IndexedDB store — the build fails if any is bundled (`tools/demo/forbidden-modules.ts`). The product build fails if any of the demo is in it (`tools/demo/demo-stays-out.ts`), including a baked route's file | #1645, #1683, #1651, #1654, #1655, #1932, #1945, #2264 |
| `apps/web` browser copy: `tools/web-app/`, `vite build --mode web-app` | AGPL-3.0-or-later | The full app at a public address, with nothing to install ([ADR 0123](adr/0123-a-copy-of-the-app-that-opens-in-a-browser.md)): the product build, written to `apps/web/web-app/dist/` with the host's `_headers`, built for a release by `.github/workflows/web-app-release.yml` and uploaded by the maintainer ([`web-app.md`](web-app.md)) | — | #5059 |
| `apps/mobile` | AGPL-3.0-or-later | Capacitor shell, native permissions, foreground service | — | #85, #87 |
| `apps/instance` | AGPL-3.0-or-later | The self-hostable instance server: a fetch-style handler, its Node listener, the API contract and error model, and the `GET /source` offer. See "The instance" below | `apps/web` and `apps/mobile` — and the client may not import it; it reaches an instance over the network, through one module (#777) | #767, #36 |
| `packages/domain` | Apache-2.0 | Canonical units and types; every conversion in the program; signing/verification; analysis computations; **the segment matcher, the effort it produces and the comparison of two of them** (#66, #67); **the route profile** (#89) | **Any platform API at all** — no DOM, no Node globals, no I/O, no network types | #25, #61, #66, #75–#78, #89 |
| `packages/fit` | Apache-2.0 | FIT / GPX / TCX decode and encode | Anything server-specific; anything under `apps/`; **anything carrying the Garmin FIT Protocol License — see [ADR 0006](adr/0006-fit-codec-licensing.md)** | #29–#32 |
| `packages/sensors/src` | Apache-2.0 | BLE sensor and trainer abstraction, and the simulator | **Any platform API at all**, as `packages/domain` — plus any BLE library, because an abstraction that names one has chosen it for all three stacks | #39, #44 |
| `packages/sensors/protocol` | Apache-2.0 | The GATT profile clients: Heart Rate, Cycling Speed and Cadence and Cycling Power — service and characteristic UUIDs, bounds-checked payload decoding, and the `GattProfile` seam itself | **Any platform API at all**, as `packages/sensors/src` — it is compiled by the same platform-free program, because the same decoders serve the browser adapter and the native stacks | #41, #42 |
| `packages/sensors/web-bluetooth` | Apache-2.0 | The browser transport: the `DeviceId → device/server/service/characteristic` map, the global GATT operation queue, the profile registry `packages/sensors/protocol` fills, and — since #49 — the **production `FitnessMachineChannel`**, which is the only place in the program that writes to a GATT characteristic | Anything server-specific; every platform global except `navigator`. **Web Bluetooth types must not escape above the transport boundary** | #40, #49 |
| `packages/physics` | Apache-2.0 | Power → speed, as separately testable terms; since #487 the coefficient set a ride and a race run, `PHYSICS_VERSION`, and the race room's plausibility rule | Any rendering, BLE or platform API | #88, #487 |
| `packages/protocol` | Apache-2.0 | The race-room wire format: every message, the encoder, a bounded decoder that refuses rather than throws, and the version handshake | **Any platform API at all**, and any production dependency | #768 |
| `packages/analysis` | Apache-2.0 | The platform-free core of a model-written ride write-up: the templates, the input builder, the history passages, the write-up screen and the angle matchers the source scan shares, the pose summary's shape, the hosted mask and the masked-word list. Moved out of `apps/web` by #1094, relicensed on the owner's consent ([ADR 0046](adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) D-4), with no behaviour change; `apps/web` and the instance import it. #1103 removed the runner, its step port and its sealed step with the device's own write-up | **Any platform API at all**, `@onyourleft/store` (its record shapes are restated structurally, and the store imports the write-up bound and the masked-word parser from here), and any model SDK (ADR 0046 D-5) | #1094 |
| `packages/operate-text` | Apache-2.0 | The Operate sections' wording and pure view models: the sentences, the closed-word tables (the registration mode, a backup's off-box state, the tunnel's state) and the functions that turn an Operate route's JSON into rows of label and value. Moved out of `apps/web` by #2644, relicensed on the owner's consent ([ADR 0069](adr/0069-the-instances-own-admin-pages-and-a-tls-only-admin-channel.md) D-7), with no change on screen; `apps/web` imports it, and the instance's admin pages from #2645 | **Any platform API at all**, **any dependency** (a route's shape is restated structurally), and anything that renders | #2644 |
| `packages/store` | Apache-2.0 | Local activity and stream persistence, its migrations, and the round-trip test harness | Anything under `apps/` | #26, #27, #28 |

`packages/domain` is filled in as of [#25](https://github.com/openzigs/onyourleft/issues/25): the
canonical representation of each quantity, the conversions into and out of the wire formats (FIT
semicircles, the FIT 1989 epoch, the FIT altitude scale and offset, the wrapping 1/1024 s and 1/2048
s event-time counters), and the validation that runs where an untrusted number becomes a typed one.
Each is tabulated with its unit, its sign rule and the bug it prevents in
[`packages/domain/README.md`](../packages/domain/README.md), which is the reference a consumer reads
rather than this file.

`packages/fit` holds the **FIT activity file decoder** as of
[#30](https://github.com/openzigs/onyourleft/issues/30), alongside the synthetic fixture corpus and
generator from [#29](https://github.com/openzigs/onyourleft/issues/29). `decodeFitActivity(bytes)`
returns the file's contents in `@onyourleft/domain` quantities plus every recoverable fault, each
carrying the byte offset it was found at; it opens nothing, so
[`packages/fit/tsconfig.platform-free.json`](../packages/fit/tsconfig.platform-free.json) compiles
`src/` with `lib: ["ES2024"]` and `types: []` and a `TextDecoder` is a compile error there. The
profile it reads is the narrow, enumerated subset [ADR 0006](adr/0006-fit-codec-licensing.md) R2
requires, and the provenance of every number in it — with the two that rest on the fixture corpus
alone named as such — is in [`packages/fit/README.md`](../packages/fit/README.md), which is the
reference a consumer reads rather than this file.

It also holds the **FIT activity file encoder** as of
[#31](https://github.com/openzigs/onyourleft/issues/31) — `encodeFitActivity(activity)`, the same
shape in the other direction, so `encode(decode(x))` needs no adapter — and **GPX 1.1 and TCX v2
import and export** as of [#32](https://github.com/openzigs/onyourleft/issues/32). The two text
formats share one shape of their own (`TrackActivity`) rather than reusing the FIT one, because a
GPX file has no `file_id`, no developer fields and no `date_time` union; what they share with
everything else is the units. `packages/fit` still depends on nothing but `@onyourleft/domain` at
runtime — including for XML, which it parses with its own reader rather than a dependency, so that
a `<!DOCTYPE` can be refused by the grammar rather than disabled by a setting. Its one
devDependency of note is `fit-file-parser` (MIT), a test-time-only independent FIT reader adopted
under #31's ruling; `packages/fit/README.md` §1 records why that is consistent with ADR 0006.

`packages/physics` is filled in as of [#88](https://github.com/openzigs/onyourleft/issues/88): the
**Martin et al. 1998** road-cycling power model, with a separately exported function for each term
of the force balance — aerodynamic drag at the air velocity, rolling resistance, the along-slope
component of gravity, wheel-bearing friction, the rotating mass of the wheels and the drivetrain
loss — plus the forward model (`powerRequired`, Equations 13 and 15), its steady-state inverse
(`steadyStateSpeedMetresPerSecond`) and the deterministic, time-step-independent tick (`advance`).
Every constant records the sentence of the paper it came from, and the ones that do not — the split
of the drag area into a coefficient and an area, and a chain efficiency the paper states twice with
two values — are flagged as such in [`packages/physics/README.md`](../packages/physics/README.md)
§2, the way `packages/fit/README.md` §3 flags a protocol number resting on weaker evidence.

It is platform-free through one `tsconfig.json` rather than two, because unlike `packages/fit` and
`packages/sensors` it has no directory that needs a platform at all. Two names escape that closure
and are handled in `eslint.config.js` instead: **`Date` and `Math.random` are ECMAScript built-ins**
and survive `lib: ["ES2024"]` exactly as `DataView` does in `packages/sensors`. They matter here
because #88 makes determinism and time-step independence acceptance criteria, and a model that reads
a wall clock is precisely the frame-rate coupling those exist against. Elapsed time arrives as a
`Seconds`.

⚠️ **Nothing consumes it yet.** #88 is scoped to the package and #51 was running in parallel, so no
screen renders a speed from this model; [#90](https://github.com/openzigs/onyourleft/issues/90),
[#91](https://github.com/openzigs/onyourleft/issues/91) and
[#94](https://github.com/openzigs/onyourleft/issues/94) are the issues that will.

`packages/store` is filled in as of [#26](https://github.com/openzigs/onyourleft/issues/26) — the
athlete, activity, lap and privacy-zone object stores, the indexes each read goes through, the
referential behaviour IndexedDB cannot declare, and the migration `up`/`down` contract — and of
[#27](https://github.com/openzigs/onyourleft/issues/27), which adds per-second streams as schema
version 2 and decides their shape in [ADR 0011](adr/0011-stream-storage.md), and of
[#46](https://github.com/openzigs/onyourleft/issues/46), which adds **recording checkpoints** as
schema version 3, and of [#61](https://github.com/openzigs/onyourleft/issues/61), which adds the
**device keypair and the signed activity record** as schema version 4 and decides their shape in
[ADR 0014](adr/0014-portable-identity.md), and of
[#64](https://github.com/openzigs/onyourleft/issues/64) and
[#66](https://github.com/openzigs/onyourleft/issues/66), which add **segments** as schema version 5
and **segment efforts and the match checkpoint** as schema version 6, and of
[#89](https://github.com/openzigs/onyourleft/issues/89), which adds **saved routes** as schema
version 7. All six later versions are purely additive and change no existing record's shape, which
is why `SCHEMA_MIGRATIONS` is still empty. The entity model:

```mermaid
erDiagram
    ATHLETE ||--o{ ACTIVITY : owns
    ATHLETE ||--o{ PRIVACY_ZONE : defines
    ACTIVITY ||--o{ LAP : contains
    ACTIVITY ||--o| STREAM_SET : "has at most one"
    STREAM_SET ||--o{ STREAM_BLOB : "one row per channel"

    ATHLETE {
        string  id           PK "opaque; #61 keys it to the device keypair"
        string  displayName
        number  createdAt        "UnixSeconds"
    }
    ACTIVITY {
        string  id                 PK
        string  athleteId          FK "every read filters on it"
        string  name
        number  startedAt              "UnixSeconds — the absolute instant"
        string  startedAtTimeZone      "IANA id — the rider's local time"
        number  elapsedTime            "Seconds, pauses included"
        number  movingTime             "Seconds, pauses excluded"
        number  distance               "Metres"
        string  visibility             "private | followers | public; default private"
        boolean hasPosition            "false is first class — the indoor case"
        number  averagePower           "Watts, optional"
        string  originalFileKey        "optional; the file itself is #27's"
        string  originalFileSha256     "optional; #37 deduplicates on it"
        number  createdAt              "UnixSeconds"
    }
    LAP {
        string  id           PK
        string  activityId   FK
        string  athleteId    FK "denormalised: it is the scoping column"
        number  ordinal          "zero-based position in the activity"
        number  startedAt        "UnixSeconds"
        number  elapsedTime      "Seconds"
        number  movingTime       "Seconds"
        number  distance         "Metres"
        number  averagePower     "Watts, optional"
        number  maxPower         "Watts, optional (#1312)"
        number  averageHeartRate "BeatsPerMinute, optional (#1312)"
        number  maxHeartRate     "BeatsPerMinute, optional (#1312)"
        number  averageCadence   "RevolutionsPerMinute, optional (#1312)"
        number  ascent           "Metres climbed, optional (#1312)"
        boolean partial          "true only: the rider stopped part-way round (#1312)"
    }
    PRIVACY_ZONE {
        string  id         PK
        string  athleteId  FK
        number  latitude       "DegreesLatitude — never leaves the device"
        number  longitude      "DegreesLongitude — never leaves the device"
        number  radius         "Metres; 500 by default (ADR 0004 decision B)"
        string  label
        number  createdAt      "UnixSeconds"
    }
    STREAM_SET {
        string  activityId            PK "a stream set IS its activity's"
        string  athleteId             FK "the scoping column"
        number  startedAt                "UnixSeconds — the instant of sample 0"
        number  sampleIntervalSeconds    "Seconds; 1 for the 1 Hz case"
        number  sampleCount              "shared by every channel — one time base"
        string  channels                 "which channels have a blob row"
        number  encodedBytes             "what this ride costs, after compression"
    }
    STREAM_BLOB {
        string  activityId   PK "with channel: the compound primary key"
        string  channel      PK "power | heartRate | cadence | speed | latitude | longitude | altitude | temperature"
        string  athleteId    FK "denormalised: the scoping column"
        string  encoding        "uint16 | uint8 | sint8 | uint16-milli | uint16-fit-altitude | sint32-semicircle"
        string  compression     "deflate-raw"
        number  sampleCount
        bytes   values          "packed, little-endian, compressed"
        bytes   present         "optional presence bitmap; absent when the channel is dense"
    }
```

Three things that diagram does not say, and that a reader coming from a relational schema will
otherwise assume:

- **`FK` is a description, not a mechanism.** IndexedDB has no foreign keys and no `ON DELETE`
  clause. Deleting an athlete cascades to their activities, laps and zones, and deleting an activity
  cascades to its laps — because `packages/store` does it, in one transaction, and not because the
  engine does. The choice and its cost are argued in `packages/store/src/activity-store.ts`.
- **`visibility` is present from version 1 with a `private` default**, per
  [ADR 0004](adr/0004-privacy-and-location.md) decision A. There is no stored start position to go
  with it: that ADR forbids a `start_lat`/`start_lng` pair a list query would select, so `hasPosition`
  carries the one bit the activity list needs.
- **Streams are packed binary, never per-sample rows.** One `Uint8Array` per channel per activity,
  each channel at a declared resolution, gaps carried as a packed presence bitmap so an absent
  sample is distinguishable from a zero. **A four-hour 1 Hz eight-channel ride costs a measured
  22.2 KiB per recorded hour** — 88.6 KiB stored, 239 KiB packed, 2.70× from `deflate-raw`. The
  reasoning, the alternatives and every measured figure are in
  [ADR 0011](adr/0011-stream-storage.md). Devices and gear are still additive object stores in a
  later schema version.
- **A recording in progress is a session header plus append-only chunks**, and it is a different
  shape from a finished ride for a different job: written every few seconds rather than once,
  appended rather than replaced, and **packed but not compressed**, because deflate on a
  five-sample window costs more than it saves and its asynchrony would put a suspension point in
  the one path that must complete before the tab dies. Recovery reads the **contiguous prefix** and
  stops at the first hole — joining the rows either side of a lost flush would shift every later
  sample onto the wrong second while producing an array of exactly the length a caller expects. The
  reasoning and the measured cost (**239.07 KiB packed for a four-hour ride**) are in
  [`packages/store/README.md`](../packages/store/README.md) §"Recording checkpoints".
- **The recording engine is generic over a channel map and lives in `packages/domain`.** It cannot
  name the eight channels: `@onyourleft/store` and `@onyourleft/sensors` both already do and both
  depend on it, so `apps/web/src/recording/channels.ts` is the composition root that instantiates
  the engine at the store's own `StreamChannelValue` and adapts a `SensorMeasurement` into a
  reading. The engine reads no clock and schedules nothing — every instant is a parameter — which is
  what lets #85's native shell reuse it unchanged and what makes every timing case testable without
  fake timers.

- **The athlete's identity is a keypair, and the ride's authenticity is a signed record.** Schema
  version 4 adds `deviceKeys` — one row per athlete, holding a **non-extractable** Ed25519
  `CryptoKey` that can sign and cannot be exported — and `activityRecords`, one row per ride holding
  the publishable artefact. The record format is specified below; the decision is
  [ADR 0014](adr/0014-portable-identity.md).

The indexes, the query each one serves, and the reasoning for every field are in
[`packages/store/README.md`](../packages/store/README.md).

### The signed activity record

Decided in [ADR 0014](adr/0014-portable-identity.md) (#61). **This section is the specification.**
It is written so that somebody with no access to this repository can write a verifier from it, which
is the point of the whole exercise — `packages/store/src/identity-verifier.test.ts` contains one
written this way, and it verifies records the app produced.

**Scheme, library and version, with the date read**, because a signature format is effectively
permanent once records exist:

| | |
|---|---|
| Signature scheme | **Ed25519**, RFC 8032. 32-byte public key, 64-byte signature |
| Digest | **SHA-256**, FIPS 180-4 |
| Canonicalisation | **RFC 8785**, the JSON Canonicalization Scheme (Informational, June 2020) |
| Implementation | **the platform's `crypto.subtle`. There is no third-party cryptography dependency** |
| Availability, **read 2026-09-06** | WebKit — Safari 17.0; Gecko — Firefox 129 (August 2024); Blink — Chrome 137 (May 2025); Node — verified on 24.20.0 |
| Record format version | **1**, and provisional until [#56](https://github.com/openzigs/onyourleft/issues/56) |

A record is a JSON object with exactly **seven** members and no others:

```json
{
  "algorithm": "Ed25519",
  "claims": {
    "activityId": "activity-1",
    "distance": 120000,
    "elapsedTime": 14400,
    "hasPosition": false,
    "movingTime": 14200,
    "name": "Zwift Watopia",
    "startedAt": 1700100000,
    "startedAtTimeZone": "Europe/London"
  },
  "contentHash": "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "format": "onyourleft.activity-record",
  "publicKey": "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
  "signature": "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  "version": 1
}
```

**To verify one:**

1. Check `format` is `onyourleft.activity-record`, `version` is `1` and `algorithm` is `Ed25519`.
   A version or algorithm you do not know is **unsupported**, which is not the same answer as a bad
   signature — see below.
2. Remove the `signature` member. Serialise what remains with **RFC 8785**, and **UTF-8 encode** it.
   That byte string is the signing input; nothing else is hashed, prefixed or wrapped.
3. Decode `publicKey` from lowercase hex into 32 raw bytes, and `signature` into 64.
4. Ed25519-verify the signature over the signing input with that key.
5. Independently, SHA-256 the activity file's bytes and check that `contentHash` equals `sha256:`
   followed by the lowercase hex of that digest.

**The rules a record must satisfy**, which are narrowings of RFC 8785 and are what an implementation
has to match:

- Member names are sorted by **UTF-16 code unit** — a plain byte/code-unit sort, never a locale one.
- Numbers use the **ECMAScript `Number::toString`** algorithm (shortest representation that
  round-trips), and negative zero serialises as `0`.
- Strings escape only `"`, `\`, the five short control forms (`\b \t \n \f \r`) and `\u00xx` in
  **lowercase** hex for the remaining characters below U+0020. Everything else is literal UTF-8.
- **`null` never appears.** "No value" is spelled by the member being **absent**. `averagePower` is
  the only optional claim.
- **Unpaired surrogates are invalid** (RFC 8785 §3.2.3). A canonicalisation that substitutes U+FFFD
  is not injective and would give two different records the same signing input.
- **Any member not listed above makes the record invalid**, at both levels. A verifier must reject
  rather than ignore: ignoring would mean re-canonicalising bytes that are not the bytes that were
  signed, and the record would then read as a forgery instead of as malformed. It is also what
  guarantees a record cannot smuggle a coordinate.

**The claims carry no location.** The ride's shape is in the activity file, referenced by content
hash; `hasPosition` is one bit and is not a coordinate. That is
[ADR 0004](adr/0004-privacy-and-location.md) applied to a document designed to be published — see
ADR 0014 D-5.

**A failed verification has five answers, not two**, and the difference matters to whoever reads it:
`verified`; `content-mismatch` (the record is authentic and the *file* is not the one it vouches
for — the signature is still valid); `signature-mismatch` (altered after signing, or a different
key); `unsupported` (a version or scheme this build does not know — **not** a forgery); and
`malformed`. ⚠️ **`content-mismatch` is only reachable after step 4 has passed**, which is why step 4
comes before step 5 above. It is an *authenticated* answer — it says the record is genuine — so a
verifier that compared the content hash first would hand it, and the `expected` string inside it, to
a record nobody signed.

**Key rotation and key loss** are documented behaviours with stated consequences, in
[ADR 0014](adr/0014-portable-identity.md) §Consequences and in
[`packages/store/README.md`](../packages/store/README.md) §"Identity". The short version: records
already signed verify forever; a lost key cannot be recovered, cannot be backed up — it is
non-extractable by design — and the answer is a new identity and a history with two provable eras.
There is no rotation in Phase 1 and replacing a key is refused.

**How a record travels in an export** — [ADR 0019](adr/0019-signed-records-in-an-export.md), #221.
It is **its own file**, `<the activity file's name>.record.json`, holding the seven-member object
above and nothing wrapping it. Not inline in the account manifest (which carries the athlete's
privacy zones and is therefore the most sensitive file in the archive, where a record is the least),
and not inside the FIT file as a developer field (which is circular: `contentHash` is the SHA-256 of
the file the record vouches for, and embedding the record changes those bytes). The account
manifest's entry for each ride carries a `signedRecord` member naming that file, or an explicit
`null` for a ride that has none — records are written by the recorder, so an imported ride never had
one, and the absence must be readable rather than inferred.

⚠️ **Step 5 above does not apply to a file taken out of an export.** The activity file in an archive
is a *re-encode* of the stored ride, and the same ride exported as GPX and as TCX is two files and
one record — so it is generally not the byte string `contentHash` names, and running step 5 against
it returns `content-mismatch`, correctly. Steps 1–4 are the whole of what an archive supports, and
they are what `verifyRecordSignature` performs; step 5 belongs to the file the record actually names.

### `apps/web`: the shell, the design system and the accessibility baseline

Added by [#48](https://github.com/openzigs/onyourleft/issues/48), which also carries the design
system — [ADR 0009](adr/0009-clean-room-posture.md) §419 attributes it to #49, and the mismatch is
recorded here rather than by editing a protected ADR in place.

Three decisions were made in that issue rather than by adding a dependency, and each is reversible
in one file:

- **Routing is hash-based and written here** (`src/shell/routes.ts`, `useRoute.ts`), not
  `react-router`. Path routing needs a server that rewrites unknown paths to `index.html`, and
  Phase 1 has no server at all (owner decision D6) — so a refresh on a deep link would 404 against
  whatever static host is serving the files. A fragment never reaches a server, works from
  `file://`, and makes every navigation a plain `<a href="#/activities">` whose keyboard, middle-click
  and open-in-new-tab behaviour is the browser's rather than ours. Revisit with
  [#7](https://github.com/openzigs/onyourleft/issues/7).
- **The design system is ours** (`src/design/`): tokens in TypeScript, one hand-written stylesheet,
  four primitives. No CSS framework and no component library. `theme.css` is asserted equal to
  `tokens.ts` in both directions, which is what makes the token-level contrast check a statement
  about what the browser paints.
- **The accessibility checker is ours too** (`src/a11y/`), for the licence and headless-DOM reasons
  in docs/agents/accessibility.md §4e. It runs on every route, in CI, as a step of its own, and it fails the build.

**Views load per navigation group since [#674](https://github.com/openzigs/onyourleft/issues/674).**
Home, the shell, the route table and the not-found page are in the entry chunk; every other view is
in one chunk per group (Ride, History, Routes, More), one module each under `src/shell/lazy/`,
loaded with a literal `import()` through `src/shell/lazy-view.tsx`. While a group arrives, `main`
holds a one-line loading status under the route's own `h1`, so the focus the shell puts on `main`
survives the view replacing it; a chunk that cannot be fetched says so with a Reload control, which
is also ADR 0027's left-behind tab. ⚠️ **Since [#871](https://github.com/openzigs/onyourleft/issues/871)
a later visit asks again**, and a reader who remembers #674's text claiming that is reading a claim
that was false when it was written: React's `lazy` remembers a rejection for good, so a view that
failed once showed the failure on every visit until Reload. `lazyView` now replaces a failed view's
wrapper once the boundary has put the failure on screen (`componentDidCatch`) — never inside the
rejection, where React's own retry of the errored render would import again and loop while the
network is off. `main.tsx` preloads every group once Home is idle, and a group
already in memory renders without suspending, because React holds a fallback on screen for about
300 ms once it has shown one. The precache needs no edit: it is derived from the build (#406).

**Since [#4147](https://github.com/openzigs/onyourleft/issues/4147) the ports only those views read
load after the first paint too.** The entry chunk had grown back from #674's 136 kB to 201 kB gzip,
and the views were not why: the instance's sealed ports, the rooms, the side camera's pairing and the
AI write-up that `main.tsx` built for them were. They are built in `src/late-ports.ts`, a chunk of its
own; `AppShell` is handed stand-ins (`src/shell/late-slot.ts`) that throw if read before they are
filled, and every group's load waits for that chunk, so no view can read one early. The entry chunk
is 128 kB gzip after it, and `apps/web/tools/bundle/entry-size.ts` fails `pnpm run build` above
140 kB.
`apps/web/tools/bundle/entry-graph.ts` fails `pnpm run build` if any view a group module names is in
the entry chunk's static graph, and `offline.browser.spec.ts` opens a route in every group with the
network off.

[#307](https://github.com/openzigs/onyourleft/issues/307) gave that design system the three things
it did not have, and each is checkable rather than a matter of taste:

- **Elevation is a surface colour, never a shadow** (`tokens.ts` §`ELEVATION_SURFACES`). Four levels,
  darkening with height because `canvas` is already `#ffffff` and there is nothing lighter to move
  toward. A shadow is invisible to every gate this repository owns — the contrast suite reads
  colours, jsdom performs no layout, and the browser gate renders a map and a 3D scene and no
  chrome — so a shadow-based system would be the one part of the design system nothing could check.
  `tokens.test.ts` requires the ramp to be monotone and every adjacent step to fall inside a stated
  band, which is what a token set to a nonsense value breaks. ⚠️ **"Darkening with height" is the
  LIGHT palette's direction since [#672](https://github.com/openzigs/onyourleft/issues/672)**: the
  dark palette (`tokens.ts` §`DARK_COLOUR_TOKENS`) goes LIGHTER with height, `tokens.ts`
  §`ELEVATION_DIRECTION` states the direction per palette and `tokens.test.ts` holds each ramp to
  its own, and which palette paints is decided before the first paint by
  `design/theme-selection.ts`'s inline script, which `tools/theme/` writes into every page. The ride
  HUD keeps the light palette in both (`theme.css` §`.oyl-hud`). ⚠️ **A device that has never chosen
  is DARK since [#992](https://github.com/openzigs/onyourleft/issues/992)** (the owner's ruling of
  2026-10-02): *Match this device* is now a stored word like *Light* and *Dark*, and an empty key is
  the default. Every browser-gate context starts with *Match this device* stored
  (`playwright.config.ts` §`FOLLOW_THE_DEVICE`), so a spec's `colorScheme` still picks its palette,
  and `theme.browser.spec.ts` empties it to measure the default.
- **Cards and panels are filled tiles** ([#992](https://github.com/openzigs/onyourleft/issues/992)):
  `surfaceRaised`, no 1 px outline, `--oyl-radius-card` (12 px) and `--oyl-space-lg` inside — a
  panel, a list–detail list item, an empty state, a Settings card, a Home ride card, a stage
  chooser card, a pairing row. A forced palette gives each the edge it no longer draws.
  `browser/look.browser.spec.ts` reads every route's tiles and title back in both palettes, with
  the rules deleted as its control.
- **The type scale has a ratio**: base 1 rem, ratio 1.25, steps −1 to 3 for reading, 4 for a menu's
  hero title (`display`, since [#936](https://github.com/openzigs/onyourleft/issues/936)) and 6 for a live
  ride metric. ⚠️ Since [#992](https://github.com/openzigs/onyourleft/issues/992) EVERY view's title is
  the display step at weight 800 in the display face (`--oyl-font-family-display`, the one token
  ADR 0043's face will replace), `h2` and `h3` step down from it, and a reading — a time, a distance,
  a power, a climb, a count — is `xxl` tabular numerals with a small unit, through one component,
  `design/Reading.tsx`. The sizes are literals and `tokens.test.ts` re-derives them — a ladder computed from
  its own ratio agrees by construction and could not fail.
- **Every token is painted by a rule.** `theme.a11y.test.ts` fails on a custom property no `var()`
  reads. It found two that nothing read: `--oyl-font-size-xl` and `--oyl-space-xl`, both declared,
  both asserted equal to `tokens.ts`, both painting nothing — which is why the headings were at the
  user agent's own sizes and the client "read as an unstyled document".

**The native controls are styled and still native.** `appearance: none` removes the platform's
drawing of a closed `<select>` and nothing else: the popup, the keyboard model, typeahead and the
accessibility tree stay the platform's, which is the line between styling a control and building a
listbox out of `<div>`s ([#307](https://github.com/openzigs/onyourleft/issues/307), PR
[#311](https://github.com/openzigs/onyourleft/pull/311), discussed in
[#308](https://github.com/openzigs/onyourleft/issues/308); this paragraph cited #305, the
segment-sweep cursor, until #667). It is reverted under `forced-colors: active`, because a control
whose OS skin has been removed *and* whose replacement skin is then flattened has no affordance left
at all. ⚠️ **Since [#667](https://github.com/openzigs/onyourleft/issues/667) the picker is styled
too**: the owner reversed #307's "no styled popup" rule in #654, and inside
`@supports (appearance: base-select)` the select opts into `base-select` with `::picker(select)` and
its options drawn from the tokens — still a `<select>`, still the platform's keyboard model and
accessibility tree. The forced-colours revert comes after it and undoes it. Checkboxes, radios, a
range and a progress bar take `accent-color` from the accent token, the file input's button is the
secondary button, and a checkbox or radio row is a declared 44 px target.

**Kinds of button, and one primary per view** ([#668](https://github.com/openzigs/onyourleft/issues/668), [#992](https://github.com/openzigs/onyourleft/issues/992)).
A rider tells the action from the setting by weight, so `design/Button.tsx` §`ButtonVariant` has
five kinds with one rule each — every one but the tertiary FILLED since #992:

| Kind | Use | Drawn as |
|---|---|---|
| **Primary** | The one action a view exists for. **At most one per view** | `Button` (default) or `a.oyl-button` — filled with `accent`, its 2 px edge in `accentText` (#2118) |
| **Secondary** | Every other action | `variant="secondary"` — TONAL: `surfaceOverlay`, an `accentText` label, no outline (an outline until #992) |
| **Tertiary** | The lowest action beside a primary | `variant="tertiary"` — text: `accentText` underlined, no fill and no edge (#992) |
| **Danger** | The destructive answer to a confirmation, **only inside a modal dialog** ([#1002](https://github.com/openzigs/onyourleft/issues/1002)) | `variant="danger"` — a `dangerSurface` fill with a `dangerAction` edge and label, LIGHTER than the filled safe answer beside it, which takes focus; a dashed edge under forced colours. Not counted as a primary |
| **Toggle** | Changes how something is shown or heard, not what happens | A single on/off: `variant="toggle"`, which **requires** `pressed` and renders `aria-pressed` (a toggle without it does not compile). An exclusive choice of two or three: native radios in a `fieldset.oyl-segmented`. Four or more: a native `<select>` |

"One primary per view" is a **gate**, not a guideline: `a11y/button-hierarchy.a11y.test.tsx` renders
every route in `ALL_ROUTES` through the real `AppShell` over both of `testing/populated-shell.tsx`'s
fixtures — the ones the reflow walk (#660) lays out — plus the ride screen in the states where its
panels meet, and fails a `main` holding two `.oyl-button`s that are neither secondary nor a toggle.
Since #1002 an open modal dialog is a view of its own (its one primary is the safe answer), and a
danger button anywhere outside a modal is a finding (`button-hierarchy.ts`
§`dangerOutsideModalViolations`).
Where it is used: the Activities sort is #660's `<select>` of four orders; Settings' units choice is
the one segmented control; *Mute sounds*, a waypoint's selection in the route builder and a ride's
*Show power* / *Show heart rate* are the toggles. An empty state whose next step is an action draws it
as a button (Routes' *Draw a route on this device*, the game's *Import a route file on the Routes screen*, Activities'
*Start a ride* and *Import or export files*). A toggle that is
on is told by a doubled border as well as the `selected` fill (WCAG 2.2 SC 1.4.1), and every state of
every kind — rest, pointer, press, focus, disabled, on — is a pair in `tokens.ts`
§`CONTRAST_REQUIREMENTS` that `browser/button-hierarchy.browser.spec.ts` reads back from the pinned
Chromium. That read-back is what now holds [#688](https://github.com/openzigs/onyourleft/issues/688)'s
hovered secondary, found at 1.40:1 on the shell harness's specimens while #667 was being built: a
state nobody meant to draw is a pair nobody declared.

**Game-style controls** ([#994](https://github.com/openzigs/onyourleft/issues/994)). The menus'
form controls are drawn the way a game draws them, and every one of them is still the native control
underneath, so its role, its keyboard and its form value are the platform's:

| Control | What it is | Where |
|---|---|---|
| **Section tabs** | The group's own pages (Ride / Trainer game / Workouts …) as one row of joined segments. Still **links**, because a page is a URL; the current one is filled, bold AND underlined, so it is not told by colour alone | `theme.css` §`.oyl-subnav-link` |
| **Switch** | An on/off **setting**: a native checkbox with `role="switch"`, drawn as a 44 × 24 track whose thumb's position is the state, handed back to the platform under forced colours. ⚠️ Not `@radix-ui/react-switch`: ADR 0042 D-6 admits Radix only where a hand-written control would re-implement behaviour, and this one re-implements none. ⚠️ A box that **agrees** to something (a picture or a ride leaving the device, the camera's acknowledgements) stays a checkbox, and so does a selection of several; a ride's *may be raced* is a switch since #4009 | `theme.css` §"A SWITCH" |
| **Chips** | A single choice of more than three: native radios, each a separate rounded chip (the kit colour) | `theme.css` §`.oyl-chips` |
| **Stepper** | − value + around a number box that still takes typing; a step is delivered as typing, so the screen cannot tell. ⚠️ Never on the trainer's ERG target form (#669, #567), and a test fails if it is | `design/Stepper.tsx` |
| **Drop zone** | Around a file input, which stays the way in; on a window 48 rem or wider a dropped file is handed to the input itself | `design/FileDrop.tsx` |

The riding position is a segmented control since #994 (a `<select>` before). `browser/controls.browser.spec.ts`
measures every new target the #316 three ways, with a control for the tabs and the forced-colours rule.

**A screen of sections** ([#1014](https://github.com/openzigs/onyourleft/issues/1014), epic #935
Phase 2). Devices, Settings, Files, Camera, Analysis, Segments and About declare `layout: 'sections'`
(`shell/routes.ts` §`RouteLayout`): `main` drops the reading measure and becomes an `oyl-pane`
container, and each view gathers its sections into one `.oyl-sections`, which a container query
lays into a grid of two columns from 40rem of pane and three from 64rem (`theme.css` §"A screen of
sections"). The grid is placed row by row with no `dense` packing, so the DOM order — the tab order,
the first control — is unchanged and the eye reads across a row and on to the next; #1014's first
cut used CSS columns, which made Files 2287 px tall at 1280×800 and sent a rider 1500 px down the
first column before the second began. A section holding a table spans every column. Settings was a page of
`--broad` cards until #3642 made it a list of groups beside the chosen one (`views/settings/groups.ts`,
a list–detail route like Activities, with each group's sections in its own file under
`views/settings/`), and Files a page of sections until #3648 made it a list of four jobs the same way
(`transfer/file-jobs.ts`). Devices gathers nothing: its garage (#942) is already a card
grid, and the width is what it lacked. A list–detail route's detail pane is an `oyl-pane` container
too, so Routes and Workouts lay their detail's groups side by side by the pane's width, not the
window's. `browser/sections.browser.spec.ts` measures the columns and the rows on the owner's tablet both ways
up, with `reflow.html?sections=prose`, `?sections=uncontained` and `?sections=columns` (the first
cut's CSS columns put back) as the controls that must fail.

**A list beside its detail** ([#670](https://github.com/openzigs/onyourleft/issues/670)). Activities,
Workouts and Routes declare `layout: 'list-detail'` on the route table (`shell/routes.ts`
§`RouteLayout`), Material 3's list–detail canonical layout taken as a pattern (ADR 0009): at an
expanded window — `theme.css` §`--oyl-list-detail-from`, 52.5rem, the one place the width is
written — the list sits in a 22.5rem pane and the detail takes the rest; below it there is one pane.
`shell/ListDetail.tsx` decides the panes by reading that property back and asking `matchMedia`, and
writes `hidden` on the pane that is not shown rather than styling it away, because the audit loads no
stylesheet (§4e of docs/agents/accessibility.md). A selection lives in the URL — `#/<list>/selected/<id>`, a route's
`selection` path, which `matchHash` matches to the LIST route with the id as its parameter — so the
view stays mounted, and back, reload and a shared link land on the same item; `#/activities/<id>`
is still a ride's own full page. An id the list did not read is read on its own (`getActivity`,
`getWorkout`, `getRoute`), and one the device does not hold is a stated "not found". Choosing an item
moves focus to the detail's heading; letting it go returns focus to the item; rotating from two
panes to one with focus in the list moves it to the chosen item's heading. Each pane is a named
region, and at two panes a skip link at the head of the list moves focus to the detail — **one way
only**: from the detail the list is where Shift+Tab already leads, and at one pane there is only one
pane. Its `href` is the page's own address, so a new tab opens the same list and item rather than the
not-found page. ⚠️ **Every selection pushes a history entry, at both widths, deliberately**: each is
an address a rider can reload or share, a middle-click opens it in a new tab, and back means the same
thing on a tablet and on a phone — `replace` at two panes would need every list link to intercept its
own click. With an item chosen the detail pane holds that item alone; Workouts' builder and Routes'
import are reached from the head of the list (`ListDetail.tsx` §`CreateLink`), which is that pane's
one primary then and secondary when the form is already on screen. The one-primary rule counts
**per pane** on a `list-detail` `main` **at two panes**, and only there: at one pane a phone scrolls
both panes as one page, so they are one view again, less a pane the layout has `hidden`
([#723](https://github.com/openzigs/onyourleft/issues/723)). `browser/list-detail.browser.spec.ts`
measures the panes side by side on a landscape tablet, with the routes switched back to `prose` as
its control, and publishes each primary action's place on arrival and with the item chosen.

⚠️ **At two panes, on a window at least 40rem tall, each pane scrolls on its own** (#723). `main` is
a column and the grid takes what the shell's one-viewport `min-height` leaves under the page's title
and summary, so choosing the fortieth ride no longer scrolls the page to the detail's heading. The
header is allowed for by the layout rather than by a number — the panes are below it in flow,
whatever it measures and whether or not it sticks — so the rule does not depend on #671's
`--oyl-header-height`. The footer takes no height in that column and the page scrolls by its one
line, which the title and summary above the panes are taller than, so no pane can slide under the
header. Each pane keeps 8 px of padding for a focus ring, which a pane that clips its overflow would
otherwise cut off, and an equal negative margin so the content stays on the grid's edges.
`list-detail.browser.spec.ts` §"#723" measures it on the owner's tablet with its insets, with the
pre-#723 layout (`reflow.html?panes=page`) as the control that must fail.

⚠️ **#307's review added a fourth thing, and it is a gate rather than a system.** The first three are
all checkable *without a browser* — a colour ratio, a number against a ratio, a `var()` against a
declaration — and that is exactly why the one part of #307 nothing could check went wrong. It made
`.oyl-header` sticky and gave `.oyl-main` a `scroll-margin-top`, and at 320×256 — the viewport WCAG
2.2 SC 1.4.10 names, and what a 1280×1024 window becomes at 400% zoom — the header covered **70% of
the screen** and "Skip to main content" landed the `<h1>` entirely behind it. Every gate stayed
green, because **this repository had no way to measure a layout**: jsdom performs none,
`theme.a11y.test.ts` reads the stylesheet as a file, and the browser gate rendered a map and a 3D
scene and never the chrome.

So the header now sticks only where it is cheap — `@media (min-width: 64rem) and (min-height: 40rem)`,
whose worst admitted case is a 97 px header on a 640 px viewport — and `apps/web/browser/shell.html`
measures it. The general rule that falls out is worth more than the fix: **`position`, `z-index`,
`scroll-margin` and the size of persistent chrome are reviewed by measuring them in the pinned
Chromium, never by reading the CSS.** docs/agents/browser-gate.md §4f is the record.

**The unsupported-browser experience is a feature of this component, not an error path.**
`src/support/bluetooth-support.ts` classifies the browser into six states —
available, adapter-unavailable, not-permitted, insecure-context, absent, incomplete — by probing
capability through `@onyourleft/sensors/web-bluetooth`, never by reading a user agent.
[ADR 0003](adr/0003-platform-support-matrix.md) decision D-7 is the source: the two states a
`'bluetooth' in navigator` check cannot tell apart are Chrome-on-Linux, where the object is present
and the adapter is unusable, and a page served over plain HTTP, where the object is withheld and the
browser gets the blame. Where the browser cannot pair, **no pairing control is rendered at all** —
a disabled one is out of the tab order and announces no reason, which is the silent failure the
issue exists to prevent.

**Where the browser or the phone CAN pair, the Devices screen is where it happens** (#659). Until
then that screen said *"Not built yet"* while Home and the More tab sent a new rider to it, and the
pairing buttons were on the Ride screen. `ride/SensorPairing.tsx` §`PairingPanel` is that block,
moved rather than copied: it drives the one ride controller `main.tsx` builds — mounted above the
router, so a device paired on Devices is the device Ride and Home show — through whichever
transport §4h of docs/agents/game.md chose. The Ride screen says what is connected, in words, and links to
Devices. The controls come first and what the platform cannot do is beneath them in a closed
`<details>`, with *"one user gesture per device"* kept outside it. *Forget* is
`SensorTransport.forget`: `BluetoothDevice.forget()` in a browser that has it, which gives the
origin's permission back, and in every transport the id stops being issued until the chooser
returns the device again. Since #716 both transports hold it to the GATT queue's thirty-second
bound: past it the device is forgotten here and the rider is told what went unconfirmed — in a
browser that it may still be listed, in the Android shell that it may still be connected
(`ForgetUnconfirmedError.holding`, #718's review). And while that late call is still running no
trainer is asked for control: when it lands it drops the link of whatever pairing of the device is
current, and a trainer holding a target with no link cannot be sent a Stop. ⚠️ **Since #721 the
hold covers the whole of a trainer's forget, from the moment it begins, and not only its late
half** — a reader who remembers control waiting only once the thirty seconds had passed is reading
the old paragraph; inside them it rested on refusing the device by id, which is unmeasured on Web
Bluetooth (`ride/controller.ts` §`holdsTrainerControlBack`). Asking is not the only way a client
comes to hold control — the FTMS client asks again by itself on a `0xFF` — and since #721 that
Request Control is held back too (`mayReacquireControl`). A trainer the rider did not ask for is
sent no raise, no workout interval and no gradient while the hold lasts, through ONE rule checked
on every write (`ride/controller.ts` §`mustWaitForForget`); an ease to a lower target still goes,
and a release is never held back. When a late call lands on a device the rider has paired again
in the meantime, the rider is told it may have dropped that connection and how to mend it — #717
chose telling over making the pairing wait (`ride/controller.ts` §`pairedAgainBeforeForgetLanded`).
Since #713 a Forget pressed while that device's pairing is still wiring ends the pairing quietly,
and whatever the pairing acquired after the press — a subscription, a trainer's control client — is
let go. `apps/web/browser/devices.browser.spec.ts` walks Home → Devices → Pair
against the scripted Web Bluetooth stack, with today's dead end as its control.

**Controls first, detail tucked** (#666, the owner's ruling on #654). Settings, Segments, Files and
the Devices screen keep a route's heading and one short sentence, then its controls, then a native
`<details>` — `design/MoreAbout.tsx`, *"More about …"* — holding the longer explanation. ⚠️ **Since
#1031 that disclosure is gone**: every section's explanation is behind its heading's ⓘ
(`design/SectionHelp.tsx`, #1013) and a screen's behind its title's (`design/ScreenHelp.tsx`, #993),
one pattern everywhere, and the mark for text that stays is `design/KeptVisible.tsx`. Nothing was
deleted: `a11y/route-sentences.a11y.test.tsx` holds every route to the sentences it rendered on
`main`. What may **never** be tucked — trainer control, what leaves the device and to whom, what an
erase cannot reach, the camera and anyone else in the room, Web Bluetooth's limits — is listed per
view in a `*_KEPT_VISIBLE` constant and held by `a11y/kept-visible.a11y.test.tsx`; the Camera screen
tucks nothing and got its first control above the fold by putting the side camera's way in first.
`apps/web/browser/controls-first.browser.spec.ts` measures the fold on every route.

#### House style for the menus

[#936](https://github.com/openzigs/onyourleft/issues/936), on the owner's decisions on epic
[#935](https://github.com/openzigs/onyourleft/issues/935). The menus are to read as a place to ride
rather than a form to fill in, and the style is set as tokens before any art is drawn:

- **The illustration style is flat, geometric landscape art drawn from code in this repository**
  (D-1): sky, hills, a road ribbon, a sun, and a rider built from `game/bicycle.ts`'s proportions,
  as the bicycle already is (and as the app icons were until #965 made them the owner's art). It
  is ours, so it needs no
  `ASSETS.toml` row and cannot be a copy of anyone's look.
- **Art paints with tokens, never literals.** Five illustration colours (`tokens.ts` §`illoSky`,
  `illoSun`, `illoHillFar`, `illoHillNear`, `illoRoad`) have a value in each palette, and a shape
  takes its colour from a class (`theme.css` §`.oyl-illo__*`). The landscape is a ramp like
  elevation (`tokens.ts` §`ILLUSTRATION_DEPTH`): nearer is darker in light and lighter in dark.
- **Art is decoration.** A drawing is `aria-hidden`, carries no text (WCAG 2.2 SC 1.4.5), and says
  nothing the words beside it do not. So no illustration colour owes contrast against another. What
  a screen draws **over** art owes a declared pair: a hero title and its line on the sky, a card's
  title on the far hills, a primary button's edge on the near hill, and the focus ring on every
  illustration colour. All of them are in `CONTRAST_REQUIREMENTS`, measured in both palettes. A new
  kind of text or control over art declares its pair before it is drawn.
- **One display step, no font file** (D-5): `--oyl-font-size-display`, step 4 of the ladder, in the
  page's `system-ui` at weight 800 (`theme.css` §`.oyl-display`), wrapping a long word rather than
  scrolling a 320 px page sideways.
- **Motion is short, and the reader can turn it off.** Two durations, `--oyl-motion-short` (120 ms)
  and `--oyl-motion-medium` (200 ms), and one easing curve. Every transition in `theme.css` reads
  them, and `theme.a11y.test.ts` refuses a duration literal above 200 ms. The
  `prefers-reduced-motion` and `update: slow` blocks collapse all of it, which
  `browser/shell.browser.spec.ts` §"#936" measures with `document.getAnimations()`. Script animation
  is to be Motion ([ADR 0041](adr/0041-motion-for-menu-animation.md)): lazily loaded, menu routes
  only, never during a ride or while the shell is immersive, and it reads the same values from
  `tokens.ts` §`MOTION_FOR_SCRIPT`. ⚠️ **It is not installed yet** — #945 used none, and the
  install moved to [#1072](https://github.com/openzigs/onyourleft/issues/1072). Nothing loops.
- **A menu route cross-fades into the next, and a ride route never does**
  ([#945](https://github.com/openzigs/onyourleft/issues/945)). `AppShell` wraps a route's view in
  React 19.3's `<ViewTransition>`, keyed by route, and `theme.css` §"THE ROUTE CROSS-FADE" runs it
  on `--oyl-motion-medium`, collapsed by both reduced-motion blocks. ⚠️ **The router had to
  change for it to run at all**: React animates only an update inside `startTransition` (or a
  Suspense reveal), and `useRoute` used to be a `useSyncExternalStore`, whose updates never are.
  It mirrors the fragment into state now, and applies each change in `startTransition` or
  synchronously as `shell/route-motion.ts` decides. ⚠️ **No transition runs to or from `ride` or
  `game`, nor while the shell is immersive**: while one runs the page is the browser's snapshot,
  and a press lands on the snapshot rather than on the control under it — a rider pressing *Start
  recording* or the game's *Ride* must never press into a picture of the page they left. Those
  navigations are applied synchronously, which React does not animate, and the `<ViewTransition>`
  carries `update="none"` so a ride view's chunk arriving afterwards is not animated either. A
  menu fade still running when a ride route is asked for is skipped first (`running-fade.ts`
  §`endRunningFade`): React does not skip it for a synchronous update, and Ride waited behind it.
  One that stalls — the browser can draw nothing for 4 s when the device is turned as a fade is
  preparing (#4662) — is ended after half a second (§`endFadeIfStalled`).
  The focus move to `main` and the document title are layout effects, because React runs passive
  effects only once a fade has finished. `browser/motion.browser.spec.ts` counts the transitions the page starts, with the synchronous
  router as its control.
- **Utilities are tokens** ([ADR 0042](adr/0042-tailwind-and-radix-over-the-tokens.md), #950).
  A screen may lay itself out with Tailwind v4 utilities, prefixed `tw:`: `tw:bg-surface`,
  `tw:p-md`, `tw:text-xl`, `tw:duration-short`. `design/tailwind.css` clears Tailwind's own theme
  and maps every token as its `var(--oyl-…)`, so a utility follows the dark palette and the HUD's
  light pin with no work of its own, and `a11y/tailwind.a11y.test.ts` fails a colour, a duration or
  an arbitrary value that is not a token, and an ink on a surface that is not a declared pair.
  `theme.css` stays the base: no preflight, and the utilities load after it, unlayered. Behaviour a
  control needs and the platform lacks comes from a Radix primitive, lazily loaded:
  `design/ConfirmDialog.tsx` is the first.
- **Nothing copies another product's look.** [ADR 0009](adr/0009-clean-room-posture.md) L1 forbids
  reproducing a competitor's layout, colour palette and icon set as a set. No part of the house style
  is drawn with another product's screenshot open.

- **The kit is `design/illustration/`** ([#938](https://github.com/openzigs/onyourleft/issues/938)).
  Seven parts, each a React component rendering inline SVG: `Sky` (with its sun and clouds), `Hills`
  (a far and a near layer, seeded so one seed is one shape on every render and device), `RoadRibbon`,
  `RiderSilhouette` (the side view of `game/bicycle.ts`'s parts list and its leg solve, with no
  proportion of its own), `SensorGlyph` (`trainer`, `heart-rate`, `cadence`, `power`, drawn here and
  from no icon set, ADR 0034 D-3), `ProfileShape` (an elevation series as a filled hill) and
  `WorkoutShape` (a workout's segments as bars of relative height). The landscape parts share one
  320×120 scene, so a screen stacks them. Its rules, each a test:
  - every part is an `<svg aria-hidden="true" focusable="false">` with no `<text>`, `<title>` or
    `<desc>`, and no attribute or style value is a colour literal. A shape names its **paint** — a
    class (`illustration/paint.ts` §`ILLUSTRATION_PAINTS`, the same table as `theme.css`
    §`.oyl-illo__*`) — and the class names the token. Beside the five illustration colours the kit
    paints clouds and the road's dashes `canvas`, the rider `ink` and the glyphs and workout bars
    `accent`, so it adds no token and owes no new pair. `illustration.test.tsx` reads the parts off
    `index.ts`'s exports, so a new part is held to this with no edit, and a fixture with
    `fill="#ff0000"` fails it;
  - a part drawn from data is **pure and bounded**: `ProfileShape` downsamples to
    `PROFILE_SHAPE_COLUMNS` (120) by `detail/series.ts`' own `downsample`, and `WorkoutShape` draws
    at most `WORKOUT_SHAPE_BARS` (120) bars, so a 200 km route or an expanded workout of thousands of
    segments puts a few hundred points in the DOM (`PROFILE_SHAPE_MAX_POINTS`,
    `WORKOUT_SHAPE_MAX_POINTS`, asserted at 100 000 samples). An empty input draws nothing rather than
    a flat line, and a gap is a gap (`traceSegments`' rule);
  - `WorkoutShape` renders **no number**: heights are each target's share of the hardest, never a
    watt or a percentage (`workouts/library.ts` §`WorkoutRow`), and a test fails on a digit in its
    text or in any attribute but its geometry;
  - nothing moves: the kit is static, and any motion a screen gives it follows the bullet above.
  `browser/shell.html?illustration=specimens` draws every part from the same specimen table the
  Vitest suite uses (`illustration/specimens-testing.ts`), and `shell.browser.spec.ts` §"#938" reads
  a pixel inside every painted region of every part, in both palettes, against the token its paint
  names, with the other palette forced as the control. The menu screens of #939 to #943 are its
  callers.
- **Route and workout cards draw their shape** ([#941](https://github.com/openzigs/onyourleft/issues/941)).
  Each card in the Routes and Workouts list panes draws `ProfileShape` from the route's stored
  profile, or `WorkoutShape` from the workout the list already expanded, across the card's foot
  (`theme.css` §`.oyl-shape-card`). It costs no read — each list still reads the store once
  (`views/shape-cards.test.tsx`). ⚠️ **Since [#982](https://github.com/openzigs/onyourleft/issues/982)
  the drawing is 48 px tall** (the owner's ruling on #935), and a reviewer who remembers a 16 px
  strip that added no height is reading the old file: the drawing takes the facts line's 1 em
  bottom margin and adds 32 px to a card, and every primary below the cards moves down by that
  per card above it and by no more (`list-detail.browser.spec.ts` §"#941", against
  `reflow.html?shape=off`, with `?shape=tall` as the control; §"#982" publishes how many cards
  fit before scrolling). ⚠️ **Since [#3665](https://github.com/openzigs/onyourleft/issues/3665) a
  workout's card is `workouts/WorkoutCard.tsx`** on both Workouts lists: the name, the length as a
  `Reading`, one muted line of facts and a 64 px profile on one fixed 150 % scale
  (`block-chart.ts` §`CARD_TOP_SHARE`) with its 100 % rule labelled. The whole card is the name's
  link target, and the zone key follows the list. Activities draws no trace on its cards: a ride's
  line is location data under [ADR 0004](adr/0004-privacy-and-location.md), and drawing one on a list is its own question.
- **Every ride is a card, at every width** ([#1041](https://github.com/openzigs/onyourleft/issues/1041)).
  The Activities table (#660's `library/layout.ts`, a table from 32 rem) is gone: each ride is a
  card in a grid, one column on a phone and more where the pane is wider (`theme.css`
  §`.oyl-activity-cards`), with its name, its date and its facts as `Reading`s — duration, distance
  in the rider's units, and average power only where the ride has it. ⚠️ **A ride card draws no
  shape**, and that is the issue's own rule rather than an omission: a shape could come only from
  what the library already reads or a summary already stored, an `ActivitySummary` carries no track,
  power sample or altitude, and no stored summary of a ride's shape exists. So the read budget is
  #62's, unchanged — one `listActivitySummaries` per page and no read per card
  (`ActivitiesView.test.tsx` §"#1041") — and with no trace drawn there is no privacy-zone trim to
  apply on a card. A stored shape summary is a store change of its own.
- **A screen with nothing on it yet is one component** ([#943](https://github.com/openzigs/onyourleft/issues/943)).
  `design/EmptyState.tsx` is a drawing from the kit (about 48 px tall, the owner's ruling of
  2026-10-01, one custom property `--oyl-empty-state-art-height`), a heading, the screen's own
  sentences as children, and **one** action — a `Button` or a `ButtonLink` (`design/Button.tsx`, a
  link drawn as a button of the same kind), primary unless the view already has its primary. It is
  a `<div>`, not a landmark. Activities, Workouts, Routes, the game's picker, Devices with nothing
  paired, Segments and Analysis use it, declared in `testing/populated-shell.tsx` §`EMPTY_STATES`;
  `a11y/empty-states.a11y.test.tsx` walks `ALL_ROUTES` over the empty fixture and fails a declared
  sentence said outside one, and `controls-first.browser.spec.ts` holds each action above the fold,
  with `reflow.html?illustration=tall` (the drawing at 50vh) as the control that must fail. Where
  the action used to be a line at the head of a list (Routes' *Import a route*, Workouts' *Build a
  workout*, Activities' *Start a ride*) it moves INTO the empty state rather than being said twice,
  and Segments puts its list ahead of its forms while it has no segment, so the action is above
  the fold.

`browser/shell.html?illustration=specimens` paints every new token until a screen does, and since
#938 draws every part of the kit.

### `apps/web/src/transfer`: import and export, and the sample grid nobody else owns

Added by [#51](https://github.com/openzigs/onyourleft/issues/51), and it is `packages/fit`'s **first
production caller**. Everything about the three file formats stays in the codec; what lives here is
the part the codec deliberately does not know about — the 1 Hz sample grid
[ADR 0011](adr/0011-stream-storage.md) stores a ride on, and the store writes either side of it.

Four things about it are load-bearing rather than incidental:

- **The batch is per file.** `import-batch.ts` gives every file its own outcome, named by filename,
  and a failure is an outcome rather than an exception. A bulk export from another platform contains
  files this project cannot read — a summary spreadsheet, a picture, whatever else — and an
  importer that stops at the first one turns a decade of history into "import failed".
- **A compressed ride is opened on the device, a piece at a time and up to the largest file the
  importers read** — [#5284](https://github.com/openzigs/onyourleft/issues/5284).
  `compressed-file.ts` does it for the Files screen alone. A `.zip` is named and not opened.
- **A distance the file does not state is derived from the track, and only then** —
  [#231](https://github.com/openzigs/onyourleft/issues/231). GPX has no lap totals and no per-point
  cumulative distance, so a file carrying five thousand positions and nothing else imported as
  **0.0 km**. `track-distance.ts` derives one from the positions, behind both of the file's own
  numbers rather than over them, and it is deliberately **not** the rule `recording/finish.ts`
  uses: a recorded ride integrates its distance from *speed*, which is right for a live sensor and
  turns an import's richest channel into a zero. Three rejections keep the sum honest — an interval
  longer than a minute is a hole rather than a straight line, a step slower than walking pace is the
  receiver drifting rather than the rider moving, and a step implying more than any bicycle has ever
  gone is a fix that jumped. The anchor is what makes the middle one work: a rejected step does not
  move it, so drift is measured as displacement from where the receiver actually was rather than one
  metre at a time forever.
- **A `.gpx` means two things, and this screen says which one it makes** —
  [#232](https://github.com/openzigs/onyourleft/issues/232). The Files screen turns a file into an
  *activity*; the Routes screen turns one into a *route*, which is what the Trainer game rides.
  "Files" is where a rider goes to import a file and it is the wrong screen for a downloaded course,
  so a course imported here used to succeed, as a ride, with the game's picker left correctly empty
  and nothing anywhere saying why. `course-shaped.ts` judges whether a GPX looked like a course and
  `route-from-import.ts` is the one action that makes a route out of it, re-reading the file from
  the rider's own disk rather than retaining three hundred files' bytes in case one of them is
  wanted. ⚠️ **The heuristic decides the sentence and never the offer**: the button is on every GPX
  the screen read, flagged or not, which is what makes a wrong guess in either direction cost one
  click. And it is deliberately **not** "the file has no speed channel" — #231's file is a real
  89-minute ride with positions, elevation, a time on every point and no speed at all, so that rule
  would file a ride as a course. Two signals together do it instead: no sensor channel of any kind,
  *and* an implied pace that never leaves a ten-per-cent band, which is a planner's assumed speed
  rather than anything a rider holds.
- **The resource bound on an import is this component's, not the codec's.** A file's *timestamps*
  decide how long the sample arrays are, and two well-formed records a decade apart ask for 315
  million slots per channel. `MAXIMUM_IMPORTED_SAMPLES` is checked before anything is allocated. The
  codec's own bound (#127) covers what it retains while decoding and cannot cover this, because the
  codec has no sample grid.
- **An export carries the athlete's real track.** [ADR 0004](adr/0004-privacy-and-location.md)'s
  privacy zones exist for what gets *published*, and Phase 1 publishes nothing (owner decision D6).
  There is no zone lookup in `export-activity.ts` and there must not be one; a share or publish path
  is a different function, and it arrives with [#7](https://github.com/openzigs/onyourleft/issues/7).
- **What the erase destroys, the export has to carry** —
  [#221](https://github.com/openzigs/onyourleft/issues/221). Two rows went in `deleteAthlete`'s
  cascade and came out in no export: a ride's **laps**, and its **signed record**. The laps were a
  plain omission in `export-activity.ts`, which read the streams and never `listLaps`, and losing
  them cost a single-ride export as much as an account one. The record needed a decision, taken in
  [ADR 0019](adr/0019-signed-records-in-an-export.md): it leaves as `<ride>.record.json` beside the
  activity file, and the account manifest names it per ride or says `null`. **Nothing here signs
  anything** — ADR 0014 forbids re-minting a record for a ride that has none, and the recorder is
  the only thing that may make one. Whenever a row is added to the cascade, this bullet is the
  question to ask about it.

What the screen may say about another platform is [ADR 0009](adr/0009-clean-room-posture.md) R3's
template, used verbatim, and `TransferView.test.tsx` asserts both approved strings and the absence of
every unapproved one. There is no "connect an account" control because there is nothing to connect
to.

**Dependencies point one way: `apps/` → `packages/`, never the reverse.** Combined with the licence
rule that is not a coincidence — Apache-2.0 code may be combined into an AGPL-3.0 work, but not the
other way round, so a `packages/` → `apps/` import would be a licence violation as well as a layering
one.

### Where the shared/deployment-specific line falls, and why it is not the usual one

Because the client owns the data and the **same computations must run identically on the device in
Phase 1 and on an instance in Phase 4**, the shared packages are not "code the client and server
happen to both need". They are **everything that is a function of the data rather than of the
deployment**.

That is why the constraint on `packages/domain` is *no platform dependency at all*, not *no server
API dependency*. A package that imports `window` or `fs` cannot run on both sides of a federation
boundary. The same code signs a record on a phone and verifies it on an instance.

What stays deployment-specific is narrow: reachability, indexing, authority and enforcement. All four
belong to the instance, and none exists in Phase 1.

### Boundaries that are enforced, not merely documented

A boundary maintained by review discipline will not survive a program this size.

**Enforced by `eslint.config.js`** since [#23](https://github.com/openzigs/onyourleft/issues/23):

| Rule | Fails when |
|---|---|
| `boundaries/dependencies` | anything under `packages/*` imports anything under `apps/*`, in either the relative or the `@onyourleft/…` workspace spelling |
| `@typescript-eslint/no-restricted-imports` | `packages/domain` names **any** Node builtin — the pattern list is derived from `builtinModules` rather than typed out, so `events`, `util` and `stream/promises` fail exactly as `node:fs` does — or `react`, `react-dom`, `vite` or `dexie` |
| `no-restricted-globals` | `packages/domain`, `packages/physics`, `packages/sensors/src` or `packages/sensors/protocol` names a DOM global (`window`, `document`, `navigator`, `location`, `history`, `localStorage`, `sessionStorage`, `indexedDB`, `caches`), a Node global (`process`, `Buffer`, `__dirname`, `__filename`, `global`, `require`) or a network global (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `Request`, `Response`, `Headers`). A named list, not a closure — the closure is the typechecker |
| `no-restricted-globals`, again | `packages/sensors/web-bluetooth` names any of the same list **except `navigator`**, which is the one platform API the transport boundary is allowed. The exception is derived by subtraction from that list rather than written out, so the two cannot drift |
| `headers/header-format` | a `.ts`/`.tsx` file's first line is not the SPDX identifier its directory requires |

`packages/domain/tsconfig.json` is what makes the platform rules a *closure* rather than a denylist:
`lib: ["ES2024"]` with `types: []` leaves no ES-external name and no `@types` package in scope, so
`fetch`, `WebSocket`, `process` and `import … from 'events'` are all compile errors, not just the
ones somebody remembered to list.

That closure is conditional and it was broken until this section was written. `types: []` suppresses
the automatic `@types` lookup but does not stop a `/// <reference types="node" />` inside a `.d.ts`
the package imports, and `packages/domain/vitest.config.ts` used to import `vitest/config` — which
pulled Vite's declarations, and through them `@types/node`, into the same TypeScript program as
`src/`. Everything above typechecked cleanly inside the package that forbids it. That config file now
imports nothing. **Any import added to a file in this package's program can reopen it**, which is why
the ESLint rules above are not redundant with the tsconfig, and why a row in this table is checked by
writing the file it forbids and running both gates — never by reading the row.

`packages/sensors` carries the same closure in two programs, for the reason `packages/fit` does.
`tsconfig.json` covers the whole package and admits the DOM, because ESLint's project service
resolves every file to the nearest one and a file outside every program is reported as "not found by
the project service" rather than as anything useful. **`tsconfig.platform-free.json` is the program
that enforces**: `src/` **and `protocol/`**, `lib: ["ES2024"]`, `types: []`, so a `navigator` or a
`BluetoothDevice` is a compile error in either. `pnpm run typecheck` runs both.

⚠️ This paragraph used to add "or a `DataView` of GATT payload" to that list, and that was never
true — `DataView` is an ECMAScript built-in and is in `lib: ["ES2024"]`. #41 depends on it being
there: a decoder that could not name a `DataView` could not be the *same parser, unchanged* for the
native stacks. What keeps GATT payload out of `packages/sensors/src` is that directory's documented
rule and review, not the typechecker.

**Still to be enforced**, by the issue that introduces the code it constrains:

- No routing-engine type above the `RoutingProvider` interface (#70).

And these are enforced with no toolchain at all, by `scripts/check-repo-rules.sh`,
`scripts/check-licence-hashes.sh` and `scripts/check-env-example.sh`:

| Rule | Fails when |
|---|---|
| `LIC001` / `LIC002` | a source file's SPDX header does not match the licence its directory requires |
| `LIC003` | a package manifest declares a licence its path does not permit |
| `LIC004` | a package under `packages/` or `apps/` has no `LICENSE` file of its own |
| `LIC005` | a licence text no longer matches the digest ADR 0001 records for it, or ADR 0001 no longer records one, or a leaf package's own `LICENSE` is not byte-identical to the canonical text its path requires |
| `SCOPE001` | ANT+ is referenced anywhere in a source tree |
| `WF001` | `pull_request_target` appears in a workflow — it receives secrets and bypasses the fork-approval gate |
| `ADR001` / `ADR002` | two ADRs share a number, or a filename is not `NNNN-kebab-case.md` |
| `ADR003` | an ADR's `## Amendments` section is not the last section, or there are two of them, or an entry does not open with a bold ISO date — see [ADR 0013](adr/0013-adr-amendments.md) |
| `XML001` / `XML002` | a `--` inside an XML comment, or a comment that is never closed — the two ways an `.xml` file this repository authors can be something no parser accepts. #225; not full well-formedness validation, and `scripts/check-repo-rules.sh` says what it therefore misses |
| `XML003` / `XML004` | a CDATA section or a processing instruction that is never closed. #229: both are regions that SUPPRESS scanning, so an unclosed one switched `XML001` and `XML002` off for the remainder of the file and it reported clean. Closure is decided where the region opens, which is what lets the file report the unclosed region *and* the violations after it |
| `ENV001` | a source file reads an environment variable `.env.example` does not list, or `.env.example` is missing |

**All of them run in CI**, on every pull request and in the merge queue, from
[`.github/workflows/rules.yml`](../.github/workflows/rules.yml). Before that workflow existed the
rules were checkable but unchecked — a distinction worth keeping in mind about every other row in
this document that says "enforced".

## Technology

Decided in [ADR 0005](adr/0005-tech-stack.md). Summary only; the reasoning and the rejected
alternatives are there.

| Concern | Choice |
|---|---|
| Language | TypeScript 6.0.3 — *not* 7.x, because typed linting does not support it yet |
| Runtime | Node 26 (Active LTS from 2026-10-28; ADR 0005's amendment of 2026-10-29) |
| Package manager | pnpm 11 workspaces |
| Web client | React 19 + Vite 8 |
| Mobile client | Capacitor, wrapping the same web build — **not scaffolded yet**; #85 |
| Local data layer | IndexedDB via Dexie 4.4.5 — installed by #26, in `packages/store` |
| Migrations | Dexie's own versioned schema; `up`/`down` pairs with a tested `down` |
| Instance data layer | **deferred to #7** |
| Test runner | Vitest 4.1.12 |
| Coverage gate | **no percentage** — every new code path covered by a test proven to fail without the change |
| Linter / formatter | ESLint 10 + typescript-eslint + Prettier 3 |
| Map rendering | **MapLibre GL JS 6.11.2** + **`pmtiles` 4.5.0**, both BSD-3-Clause — installed by #63, in `apps/web` (ADR 0010 D-1) |
| Basemap | Protomaps basemap as a PMTiles archive on storage this project controls. ⚠️ **This row used to read "not published yet — #53" and no longer does**: #53 published a continental-US extract of a pinned daily build on 2026-09-16, and #63's browser gate has rendered from it. ⚠️ **Since #534 every build draws it by default** — `apps/web/src/map/basemap.ts` §`PUBLISHED_BASEMAP_URL`, a committed constant because `.gitignore` refuses a committed `.env.production`; `VITE_BASEMAP_PMTILES_URL` overrides it and `none` turns the map off. ⚠️ **Since the owner's decision of 2026-09-25 a rider can turn the tiles off too**: Settings' *Ride map* switch, on by default and kept on the device (`apps/web/src/map/tiles-preference.ts`), which builds a style with no source at all, so the tile host is contacted by nothing while the ride's line and the OpenStreetMap credit still render. ⚠️ **A published archive object must never be deleted or renamed while any shipped build names it.** The URL is baked into every web bundle and every APK, dated object name included, and an installed APK is not updated when #53 publishes a newer build — so deleting `basemap-us-20260914.pmtiles` would take the map away from every old client, silently (one request, two console errors, no message: #535's review measured it). A newer build is published beside it under a new name, and the old one is removed only once no build in use can name it. A reviewer who remembers "it is not in `.env.example`" is reading the old row: the template now documents it as the default. ⚠️ **Since 2026-11-02 the default is this project's own build** (ADR 0062), `basemap-us-oyl-20261031.pmtiles`, clipped to the US outline. #1557's unclipped `-20261030` build and the Protomaps `basemap-us-20260914.pmtiles` stay published beside it ([`apps/web/tools/basemap/README.md`](../apps/web/tools/basemap/README.md) records what was checked). Coverage is the 50 states at z0–15. Outside them the archive holds no tile, so the map is the ride's line on a plain background, and the world's read counts the absent tiles as `outside-archive`. Its host is named in `docs/privacy-policy.md` and the Data Safety declaration, and `privacy/no-network.test.ts` fails when it moves without them. The gate's *default* archive is still the synthetic one built by `apps/web/browser/pmtiles-fixture.ts`, which contains no OpenStreetMap data. ⚠️ **Since #578 the map carries place and road names**, set in Roboto v2.138 (Apache-2.0, the last release before Roboto moved to OFL) from signed-distance glyph ranges `apps/web/tools/glyphs/` generates from the committed font into `apps/web/public/glyphs/Roboto-Regular/`, with the font's own licence beside them. The style names them at the relative `./glyphs/{fontstack}/{range}.pbf`, so no request leaves the app's origin for a label and the privacy policy is unchanged; they are precached (586 KiB). ⚠️ MapLibre (6.10, and 6.11 since #756) draws a glyph from the device's own font whenever a range cannot be fetched, so a missing range degrades the typeface rather than blanking the label — `map.browser.spec.ts` §"place names" measures that and asserts on the requests rather than the ink |
| Terrain | Since [#2013](https://github.com/openzigs/onyourleft/issues/2013): an extract of Mapterhorn's terrain tiles (Terrarium-encoded, 512 px lossless WebP, zoom 12 only, the contiguous United States, 14.44 GB) as a PMTiles archive on the basemap's storage, on the owner's rulings of 2026-11-02 (the lower 48 on R2) and 2026-11-24 (zoom 12 only). The route planner and the route editor read a drawn line's heights from it **in the app**, at zoom 12, so a drawn route has its climbs with no instance and no routing engine: `apps/web/src/terrain/` (`terrain-source.ts` is the one module that asks for it, by its own `fetch`, pinned in `privacy/no-network.test.ts`; `decode.ts` holds a tile to ADR 0087 D-3's bounds; `route-heights.ts` samples it), over `packages/map-features/src/height-tile.ts`. `VITE_TERRAIN_PMTILES_URL` overrides `terrain/config.ts` §`PUBLISHED_TERRAIN_URL`, `none` turns it off, a build with no basemap reads no heights, and a build whose basemap is not the published one reads no heights unless the variable is set (the owner's ruling of 2026-11-24). The map-tiles switch governs it. Since [#2899](https://github.com/openzigs/onyourleft/issues/2899) an **open-world ride** reads its road's heights from the same archive as it goes (ADR 0087): `apps/web/src/game/open-world/heights.ts` holds the one to four z12 tiles round the rider under ADR 0090's rules, the rolling route (`packages/domain/src/route/rolling.ts`) takes each 10 m sample's height from them, a bridge or a tunnel is level between its ends, two samples more than 4 m apart are no-data, and where the heights are not known the grade sent walks to 0 % at 1 % a second. The object was uploaded on 2026-11-24 and verified against the local extract that day (`terrain:check -- verify`). `apps/web/tools/terrain/README.md` has the steps and the sources' licences; the object is never deleted or renamed while a shipped build names it |
| Third-party licence notices | **Generated and committed, then gated** ([#664](https://github.com/openzigs/onyourleft/issues/664)). `scripts/check-third-party-notices.mjs` reads the union of every workspace package's `--prod` closure through the same `discoverPackages`/`readClosure` `check:licences` uses, copies each package's own `LICENSE`/`LICENCE`/`COPYING`/`NOTICE` text verbatim, adds the APK's native libraries from the reviewed `apps/mobile/native-closure.json` (held to Gradle by `apps/mobile/src/android/native-closure.test.ts` where Gradle has run) and writes `apps/web/public/licences/third-party.txt` — served from `dist`, precached, in the APK — and its contents to `apps/web/src/credits/third-party-contents.txt`, which the Credits screen inlines; *Show the full notices* there reads the whole document into the screen through a dynamic `import()` of the committed file (`apps/web/src/credits/notices-document.ts`), because a link to it opened over the app in the Android WebView with no way back. `check:notices` regenerates both after its own frozen install and fails on any difference; docs/agents/licence-gates.md §4g "Admitted is not the same as noticed" is the rest |
| Real-time transport | deferred to [#16](https://github.com/openzigs/onyourleft/issues/16) |

Installed as of #23: the toolchain above, React 19.2.8, React DOM 19.2.8 and Vite 8.3.0. Everything
else in the table is a decision that no `package.json` has acted on yet. `docs/agents/project-state.md` section 4b
keeps that list; the commands are in section 4a.

### The map dependencies, recorded because #63's definition of done asks for it

| Package | Version installed | Licence, verified from the installed tree on the date given |
|---|---|---|
| `maplibre-gl` | **6.23.0** | BSD-3-Clause (2026-12-24) |
| `pmtiles` | **4.5.0** | BSD-3-Clause (2026-09-30) |

⚠️ **`maplibre-gl` read 6.7.0 here until [#489](https://github.com/openzigs/onyourleft/issues/489)**,
which took Dependabot's 6.10.0 after re-running the browser gate against it; a reviewer who
remembers 6.7.0 is reading the old file. The bump added `bidi-js` and `require-from-string` to the
closure below, both MIT, so its licence sentence is unchanged. ⚠️ **And it read 6.10.0 until
[#756](https://github.com/openzigs/onyourleft/pull/756)**, which took 6.11.2 with the browser gate
re-run: its `LICENSE.txt` is byte-identical to 6.10.0's and its dependencies are the same, so the
closure did not move. `pmtiles` was not bumped; its licence was re-read from the installed tree the same day.
⚠️ **And it read 6.11.2 until [#4757](https://github.com/openzigs/onyourleft/issues/4757)**, two bumps
late: [#1177](https://github.com/openzigs/onyourleft/pull/1177) took 6.12.0 and
[#4744](https://github.com/openzigs/onyourleft/pull/4744) took 6.23.0, and neither changed this
section. At 6.23.0 `package.json` says BSD-3-Clause and `LICENSE.txt` is byte-identical to 6.12.0's;
the closure below was walked again from the installed tree on 2026-12-24 and its licence sentence is
unchanged (`zustand`, MIT, is new in it since #4744).

Both land in `apps/web`, which is AGPL-3.0-or-later; BSD-3 is admissible there and under `packages/`
alike, and what keeps them in `apps/` is the DOM rather than the licence (ADR 0010 D-1 says so in as
many words). `pnpm why maplibre-gl --recursive` lists `@onyourleft/web` and nothing else, so neither
reaches `packages/*` — unlike the devDependencies that arrive there through Vitest, which `CLAUDE.md`
§3 records as the trap.

Their closure adds BSD-2-Clause, ISC, MIT and one `(MIT OR Apache-2.0)` and no GPL, no AGPL and
nothing non-OSI. The lazy map chunk is **1 008 kB minified** (269 kB gzip) at 6.23.0, built from
`main` on 2026-12-24 (it said 1 036 kB here at 6.11.2, against 1 031 kB for 6.10.0
built from the same tree on 2026-09-30, 1 006 kB for 6.10.0 at #489, and 977 kB at
6.7.0; the chunk carries this app's map code as well as MapLibre's, so it moves with that code
too), which is why `apps/web/src/map/maplibre.ts` is
reached through a dynamic `import()` and lands in its own chunk: a rider who only opens indoor rides
never downloads it.

⚠️ **MapLibre v6 needs a second file emitted beside that chunk, and no bundler emits it by
itself.** Every vector tile is parsed in a Web Worker, and MapLibre finds that worker with
`new URL('./maplibre-gl-worker.mjs', import.meta.url)` — under a bundler `import.meta.url` is the
hashed chunk MapLibre was bundled into, and the expression is built from a variable, so it is not
statically analysable and the file is never emitted. The request 404s, the `Worker` is constructed
anyway, every tile-parse message is sent into it and never answered, and the map fetches all its
tiles and draws none of them, with no error anywhere.

`maplibre.ts` therefore calls `setWorkerUrl` with a URL imported as
`maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url`. **`?worker&url` and not `?url`**: it makes
Vite bundle the worker with whatever it imports. Until MapLibre 6.13 that was the difference between
a map and a blank one: the dist worker imported its sibling `maplibre-gl-shared.mjs`, so a verbatim
copy of one file failed on its first import and produced the same blank map by a different route.
⚠️ **Since 6.13 the worker stands by itself**: at 6.12.0 it was 19 kB beside a 517 kB sibling, and
from 6.13.0 it is the whole 508 kB and the sibling is an empty file. A verbatim copy now draws the
same map, and `docs/agents/browser-gate.md` records that measurement at 6.23.0. `?worker&url` was
left as it is: the bundled file is no larger than the copy, and a worker that imports a file again
would be bundled with it. `pnpm run build` emits `assets/maplibre-gl-worker-*.js` (506 kB at 6.23.0,
referenced only from the lazy map chunk, so the code split is unaffected).

This was found by #63's browser gate only once it had a real archive to render — see below.

### What a cold map load costs, measured

[#63](https://github.com/openzigs/onyourleft/issues/63)'s eighth criterion asks for time to first
painted tile on a cold cache, *recorded in the PR*. It is recorded there and, because a number in a
pull request body ages out of sight, in [spike 0004](spikes/0004-cold-load-first-painted-tile.md).

| | Loopback fixture archive | Hosted archive over the internet |
|---|---|---|
| First painted tile, from `renderer.create` | 206.0 ms (205.3 – 208.8) | **525.6 ms** (488.4 – 561.6) |
| From navigation start | 246.1 ms | 564.6 ms |

Medians of seven runs each, macOS on Apple silicon, Chromium 1243, 2026-09-16. The hosted
configuration therefore costs **about 320 ms more**, against [ADR 0010](adr/0010-map-tiles-and-routing.md)
D-1's estimate of *"up to ~300 ms on a cold request"* — close, and slightly optimistic. An amendment
on that ADR records it.

⚠️ **Every response carried `cf-cache-status: DYNAMIC`**, so nothing is cached at the CDN edge and
each range request is an origin hit. That is the largest available improvement to the figure and it
is a configuration change on #53's side, not a code change here.

⚠️ **The hosted half of the browser gate is opt-in and CI does not run it.**
`OYL_HOSTED_BASEMAP_URL` turns it on; unset, the block is skipped, because a gate that needs
somebody else's CDN fails on an aeroplane. `apps/web/browser/hosted-archive.ts` argues that trade and
says what is done about the skip — chiefly that everything decidable without a network is decided
there and asserted in `pnpm run test`.

### Segment matching: every tolerance, and that each is ours

[#66](https://github.com/openzigs/onyourleft/issues/66)'s definition of done asks for the chosen
tolerances to be recorded here **with their justification, labelled as our own tunables**. They are.

⚠️ **None of these is parity with anything.** Strava's documentation names an endpoint proximity
rule and a "Gap Threshold" and **publishes no number for either**; #65's body records that, and
describing any figure below as matching another product would be inventing a comparison nobody can
check.

| Tunable | Value | Why that number |
|---|---|---|
| `DEFAULT_ENDPOINT_RADIUS_METRES` | **15 m** | Roughly three times the 3–5 m horizontal error commonly quoted for a consumer receiver under open sky. Admits an ordinary bad fix without admitting the next street over. Stored **per endpoint**, because the right value is a property of the road — a segment ending at a roundabout wants more slack than one on a straight |
| Endpoint *reach* radius | `radius + spacing / 2`, **derived per ride** | Not configured. A rider who passes exactly through an endpoint records a sample no further than half the sample spacing from it, so detecting everyone who genuinely came within the radius requires exactly this and nothing wider. A 1 Hz ride gates at ~19 m and a 10 s ride at ~57 m, and the difference is a property of the two recordings |
| `DEFAULT_BEARING_TOLERANCE_DEGREES` | **60°** | Deliberately loose. Its job is to reject travelling the *other way* — 180° off, nowhere near this — not to check that a rider held a line. The bearing is estimated from two GNSS samples metres apart, which is noisy at low speed, and that noise is why it is not 20° |
| `SIMILARITY_METRES` | **25 m** | Two-sided. Not larger: a road and the cycleway beside it are commonly 15–25 m apart, and a false effort is the failure that destroys a board. Not smaller: an honest traversal through a built-up section misses at 10 m and the rider is told nothing |
| `GAP_SECONDS` | **20 s** | Derived. A device recording every 10 s — the slowest smart-recording interval in common use — produces a legitimate 10 s spacing, so the threshold must sit above it or every such ride is one long gap. Twice that admits one dropped sample and refuses two |
| `COMPARISON_STEP_METRES` | **10 m** | Both compared paths are resampled to this step before the curve comparison. Discrete Fréchet couples *vertices*, so its value otherwise carries a floor of half the coarser path's spacing — about 42 m for a ride recorded every 10 s, against a 25 m threshold. At a 10 m step the floor is ~5 m |
| `CELL_DEGREES` | **0.01°** (~1.1 km) | The prefilter cell. Much smaller and a 400 m segment's cover spans several cells for no gain; much larger and a city's whole corpus lands in one cell and the prefilter stops filtering |
| `PREFILTER_MARGIN_METRES` | **100 m** | How far outside its own footprint a **corpus** cover reaches (#291). Not smaller: stage 1 must not reject a pair a later stage could still report, and the widest tolerance downstream is the endpoint gate at ~57 m for a 10 s recording. Not larger: the margin *is* the dilation of stage 1's corridor, and [spike 0003](spikes/0003-segment-prefilter-margin.md) measures 10–16% more candidates at 100 m against 57–123% for the one-cell halo #291 proposed. **The ride's cover is not padded** — a set intersection is symmetric, and the ride's is the larger set |
| `MINIMUM_SEGMENT_LENGTH_METRES` | **400 m** | #64's, derived there: ~30 m of combined endpoint uncertainty held to about 7.5% of the segment |
| `COMPARISON_CHECKPOINTS` | **21** (every 5%) | A display budget for #67's overlay, not a resolution claim: twenty-one rows is a table a person can read, and neither effort has finer resolution anyway — a ride recorded every 10 s has one sample per 83 m |
| `EFFORT_LIMIT` | **200 efforts** | What one segment screen decodes. Each row costs one activity lookup, and the store returns efforts fastest first, so the truncated tail is the slow end — the personal best is never the part that is cut |
| `SWEEP_PAGE_SIZE` | **25 activities** | A latency budget rather than a throughput one. The sweep yields to the caller between pages so the tab keeps painting; raising it makes the sweep marginally faster and the page perceptibly worse |

⚠️ **Do not tune any of these to improve a miss rate without re-running the false-positive cases.**
That is the exercise #65 warns makes the failure worse rather than better, and both cases are
written — a parallel road rejected at the endpoint gate, and a detour sharing both endpoints
rejected by similarity. They fail at *different stages*, so one of them alone leaves the other
threshold untested behind a passing test.

⚠️ **`COMPARISON_STEP_METRES` buys its accuracy with an assumption**: that a rider travelled in a
straight line between two recorded samples. At an 83 m spacing on a curving road that is worth tens
of metres, and it makes a false positive *more* likely at a coarse interval than at 1 Hz.
`packages/domain/src/segment/frechet.ts` states it where the code is, because the honest position
is that at a 10 s interval the recording does not contain the information and the choice is between
a stated assumption and refusing to match those rides at all.

### The route profile: the three windows, and what each one costs

[#89](https://github.com/openzigs/onyourleft/issues/89) asks for the smoothing window to be recorded
with its rationale. There are three windows rather than one, and splitting them is what lets the
issue's two named failure modes be avoided at the same time rather than traded against each other:
*"too little and the trainer oscillates; too much and a real 12 % wall arrives as a gentle 6 %"*.

| Tunable | Value | Why that number |
|---|---|---|
| `PROFILE_RESOLUTION_METRES` | **10 m** | The distance grid elevation is resampled onto. The same step `segment/frechet.ts` uses, and for a related reason: a rider at 25 km/h covers 7 m in a second, so a 1 Hz recording carries no detail below it and an SRTM elevation grid is coarser still. A **target** — the grid is stretched by up to half a metre so its last sample lands exactly on the route's end, which is what makes a loop's wrap exact |
| `DESPIKE_WINDOW_METRES` | **30 m** (three samples) | A **median**, not an average. It removes an isolated bad elevation reading completely and leaves a real step exactly where it is, so it costs nothing in fidelity — which is what lets the slope window below stay narrow. Three is the smallest window a median can act on and enough: after resampling, a lone bad reading is a single sample |
| `GRADIENT_WINDOW_METRES` | **100 m** | The baseline the least-squares slope is taken over. A 2 m elevation error is 2 % of gradient here and 20 % over a 10 m baseline; against that, a constant grade longer than the window reads at its true value in the middle, so a sustained 12 % is still 12 % |
| `ASCENT_THRESHOLD_METRES` | **3 m** | Total ascent is accumulated by *run* rather than by step: a climb counts once it has risen more than this above the last turning point, and then at its **full** height. About the vertical accuracy of the sources a route arrives with, so below it a rise is not distinguishable from noise |
| `LOOP_CLOSURE_METRES` | **25 m** | How near a route's two ends must be for `loop: true` to be honest. One recording sample at 90 km/h, and inside the width of a road junction. A route marked as a loop whose ends are further apart than this is **refused**, rather than wrapping a rider from a hilltop to a valley floor |

⚠️ **The median removes ONE bad sample and not two adjacent ones**, and that boundary is asserted
rather than assumed — `packages/domain/src/route/profile.test.ts` has the case both ways. Widening
`DESPIKE_WINDOW_METRES` is the lever if a source ever needs it, at the cost of removing real
two-sample features along with them.

⚠️ **The 100 m slope window flattens a real feature shorter than about 100 m.** A 30 m ramp at 15 %
between two flat stretches reads a few percent. That is the deliberate trade and the alternative is
worse: a shorter baseline makes a 2 m elevation error worth 10 % of gradient, and #90 writes this
number to a device that applies physical resistance to a person who is pedalling.

### Route planning: an interface, a draft, and no engine

[#70](https://github.com/openzigs/onyourleft/issues/70), [#71](https://github.com/openzigs/onyourleft/issues/71)
and [#72](https://github.com/openzigs/onyourleft/issues/72) split across the licence boundary the way
#39 and #40 do, and for a reason [ADR 0010](adr/0010-map-tiles-and-routing.md) D-4 states rather than
one invented here.

| Piece | Where | Why there |
| --- | --- | --- |
| `RoutingProvider`, the named riding preferences, the response validation | `packages/domain/src/routing/` | D-4: *"the interface outlives the transport… a permissive engine can be compiled in and a GPL one cannot."* An Apache-2.0 leaf is where that stays possible. Validation is here rather than in an adapter so the second engine #70 requires does not get a second, weaker copy of the rule |
| The draft, undo, the reload, the profile, the screen | `apps/web/src/routing/`, `apps/web/src/views/RouteBuilderView.tsx` | Product decisions and a DOM |
| The HTTP adapter | **nowhere** | Nothing is running. #53 stands Valhalla up; until it does, an adapter would be code a reviewer reads as evidence an engine was talked to |

**Two things about the profile are worth finding here rather than in a diff.** The ascent, the
despiking and the least-squares gradient are `routeProfile` from `packages/domain`, unchanged — a
route drawn in the builder and one imported from a GPX file must not disagree about the same road,
which is #73's own criterion. What is *not* shared is the void handling, and the two differ on
purpose: `routeProfile` interpolates across a missing height, because for an imported ride a ramp
between two known heights beats moving the geometry; #72 requires a *planned* route to render the
hole as a hole and report its ascent as incomplete. So the interpolation still happens — a chart
needs numbers — and `ElevationCoverage` records where, so the screen can say the total is a floor.

And the elevation source is stored **with the route** and never substituted when absent. #72's
reason is comparability: two routes computed from different DEMs must not be read as comparable, and
a decoder that supplied a plausible default would make that undetectable. ADR 0010 D-5 adds a second
reason that is not about data quality at all — the Copernicus notice travels with adapted data, so a
dataset name that stopped at the screen would never reach the export.

### The route profile's first consumers, and how the trainer half is split

[#89](https://github.com/openzigs/onyourleft/issues/89) landed the profile with no consumer, exactly
as `packages/physics` did. It has two now, and they are split across packages for the reason the
recording engine is:

- **`packages/domain/src/trainer/`** ([#90](https://github.com/openzigs/onyourleft/issues/90))
  decides *what* gradient and *when* — the grade at the rider's position, the 1 Hz rate limit, the
  deadband. Written on the recording-engine pattern: **time arrives as a parameter**, nothing reads
  a clock, which is what makes *"at a +6 % section the trainer is told +6 %"* an assertion rather
  than a stopwatch exercise.
- **`packages/sensors/protocol/`** decides how to get it onto a control point that runs one
  procedure at a time. It **coalesces** rather than throttling: at most one write in flight, at most
  one waiting, and the waiting slot holds the *newest* offer. Refusing new offers would also bound
  the queue and would leave the trainer simulating the oldest hill in the backlog until it drained.
- **`apps/web/src/routes/`** ([#73](https://github.com/openzigs/onyourleft/issues/73)) is the other
  consumer: a rider imports a GPX route, names it and saves it, and the profile is what gets stored.
  ⚠️ **It is also the only producer of `RouteProfile.loop`**, and until
  [#296](https://github.com/openzigs/onyourleft/issues/296) there was none at all: every loop
  feature in the game — the wrapped road markings, the lap counter, the elevation strip's second
  lap — was correct, tested and unreachable, because nothing a rider could do set the flag.
  `import-form.ts` is the tick box that sets it and records why the geometry is not read instead.
- **`packages/domain/src/pacer/` and `packages/physics/src/pacer.ts`**
  ([#92](https://github.com/openzigs/onyourleft/issues/92)) are the third: a synthetic rider pacing
  the same profile. The split across two packages is **forced rather than chosen** — the rule needs
  `gradeAt`, which is in domain; the rider needs `advance`, which is in physics, and physics depends
  on domain, so the reverse would be a cycle.
  ⚠️ **That pair had no caller under `apps/` until
  [#237](https://github.com/openzigs/onyourleft/issues/237)**, and a reader who remembers this list
  as three producers and no consumer is reading the old file. `advanceBot` is now called by
  `apps/web/src/game/simulation.ts`, inside the **same fixed-step loop as the rider** — so the bot
  goes through one integrator with the rider rather than two that agree, and a backgrounded phone
  that costs the rider steps costs the bot exactly the same ones. It was built, tested, green and
  unreachable for five weeks, which is the shape #237 names: *an optional parameter nobody supplies
  and a function nobody calls are both perfectly well typed*, and no gate here looks at wiring.

⚠️ **The bot pacer is outside Peloton's leaderboard claims by construction, not by argument**, and
[ADR 0007](adr/0007-patent-posture.md) D4 is where that is decided. '026 claim 1 needs *"archived
performance data … previously generated by the other users"* and '886 claim 19 needs *"live
performance parameters"*; a bot has neither, because **there is no recorded ride behind it** — not
this rider's, not anyone's. Its whole input surface is a chosen intensity, a constant mass, a route
profile with no time axis, and an elapsed time the caller supplies. #92's fifth criterion asks for
that to be *checked rather than assumed*, so it is enforced three ways: a compile-time constraint on
`BotPacerPlan` that sends every non-scalar field to `never`, a runtime key allowlist in the tests,
and the platform-isolation gates that leave no I/O through which stored data could arrive. Own-ride
ghosts (#93) are a separate question that D4 rules on separately.

⚠️ **A route is not a ride, and the sharing rules differ because of it.** ADR 0004's privacy zones
trim a ride's track and leave a shareable ride. A route's endpoints are usually the athlete's front
door and *are the point of the route*, so `apps/web/src/routes/share.ts` **refuses** to publish one
whose start or end a zone would remove rather than publishing a truncated line that begins somewhere
the rider never starts. There is no "hide the first 200 m" that leaves a usable route.

⚠️ **Editing a route updates in place and is guarded by `RouteRecord.updatedAt`.** With no server
there is no lock to take, so an editor keeps the `updatedAt` it read and hands it back; a mismatch
is refused. The comparison is on the value read rather than on which timestamp is newer, because two
saves inside one second is exactly what a second tab produces.

### The heart-rate hold: one writer, one envelope, and no instance (#1238–#1241)

[ADR 0048](adr/0048-workouts-that-change-during-the-ride.md) D-1's fast loop. A workout block,
`heart-rate-hold`, whose ERG target moves in small bounded steps to keep the rider's heart rate in
a range they chose. It needs no instance and no model.

| Half | Where | What it owns |
|---|---|---|
| The block and format version 2 | `packages/domain/src/workout/workout.ts`, `format.ts` | the shape, `validateWorkout`'s refusals, and a file written at the lowest version that carries it |
| The decision | `packages/domain/src/workout/heart-rate-hold.ts` | H1–H11 as named constants: eligibility, floor and ceiling, settling, the 5 s update and its step limits, overshoot, silence, implausible readings |
| The one writer | `packages/domain/src/workout/player.ts` | asks the hold for a target and emits it in its own `write-target`. The stall rescue goes first, and a pause makes a new hold |
| The wiring | `apps/web/src/workout/session.ts`, `ride/controller.ts` | heart-rate readings in from the same call as the recorder's; no strap is no history, a quiet strap a stale one; the machine's range as H3's floor and ceiling |
| The words | `apps/web/src/workout/hold-text.ts` | every sentence; when `hold-changed` is said (announcements on, once a minute at most, never in the last 30 s of a hard segment) |
| The screens | `ride/WorkoutPanel.tsx`, `game/GameView.tsx` | the range, the target and the sentence, kept visible; the game's HUD shows a short line in the trainer line's place, free while a workout owns the trainer |
| The closed loop | `packages/sensors/protocol/src/heart-rate-hold.closed-loop.test.ts`, `apps/web/src/ride/controller.test.ts` §"#1240" | #1238's simulated heart, read through the real decoder, against the real player and, in the second, the real controller, session and ERG writer |

⚠️ **Nothing new reaches the control point.** The hold's targets go through the same ERG writer
and `gatedTargets` as every workout target, a hand-set target is refused while a workout runs,
and the release is still `releaseTrainer`. The simulated heart's gain and lag are Hunt & Hurni's
means, which are test defaults and not a claim about any rider.
What a real heart, strap and trainer do is
[validation 0004](validation/0004-heart-rate-hold-and-re-plans.md) Part A, not yet run.

### Re-plans during the ride: the vocabulary and the device's validator (#1242)

[ADR 0048](adr/0048-workouts-that-change-during-the-ride.md) D-1's slow loop. The contract is
`packages/domain/src/workout/replan.ts`: the instance job calls its `decodeProposal` (§"Re-plan
jobs — #1243"), and since #1244 the device calls its `validateProposal` (§"Re-plans during the
ride: the device half — #1244", below). Both import this one module so the vocabulary cannot drift
between them. ⚠️ A reviewer who remembers this paragraph saying *"Nothing calls `validateProposal`
yet"* is reading the old file.

| Part | What it owns |
|---|---|
| `decodeProposal` | P1. A proposal is four keys, a move from a closed list whose every value is on a short list, and a reason from a closed list. An unknown key, a value off its list, or a string anywhere but `workoutId` refuses it whole. It carries no watt, no share and no sentence |
| `validateProposal` | P2 to P7, on the device, pure, with `now` as a parameter. Accepted: the next `PlanRevision`, in which nothing at or before the block being ridden differs, and the workout the player reads from the next boundary. Refused: the rule, and nothing of the proposal |
| `ReplanRecord` | P9: the move, the rule that decided and the time, for every decision. A refusal keeps its move only when the proposal decoded and, for a swap, named one of the rider's own workouts |

**Eleven things ADR 0048's words leave open are the owner's rulings of 2026-10-12 (#1296).** They
are recorded in the ADR's amendment of that date and in that file's header, under these numbers.
How 2's +10 % and a replaced hold are measured is the owner's ruling of the same day on
[#1300](https://github.com/openzigs/onyourleft/issues/1300), in the amendment after it:

1. A scale reaches steady and ramp blocks as well as intervals blocks; a hold and a free ride are
   not scaled.
2. A swap is bound by P4's +5 % a move and +10 % in total. A move's +5 % is measured on the highest
   share of the block swapped in against the block it replaces as ridden now, **a replaced hold at
   its start share** (#1300; two holds are compared start with start and ceiling with ceiling).
   **The +10 % is of the share the place was loaded with, so it is a true 10 %** (#1300): 0.7,
   then 0.735, then 0.77175 is refused, as is a +5 % scale of a block swapped in at +5 %. The count
   is carried by the new block in points of that share and does not go back to 0. Every swap is a
   harder move.
3. Shortening a recovery (a block whose lowest share is under the highest share of the block after
   it) is a harder move, as an extension and a hold range moved up are.
4. A free ride may be swapped in with none loaded; every other kind needs a block of its own kind
   in the loaded workout.
5. The validator does not read the machine's minimum. The workout session raises a target it
   writes to that minimum (`apps/web/src/workout/session.ts`, #1297). One exception (#1305): for a
   workout's own target more than 50 W under the minimum it writes nothing and tells the rider,
   when it knows of no target on the trainer at or above that minimum. Where the trainer may hold
   one, the minimum only eases and is written whatever the gap.
6. Warm-up and cool-down are the first and the last block.
7. A scale is counted for each share in percentage points of the share the block joined the plan
   with, so +5 % twice is +10 % exactly; what is counted is the change reached, so a share a bound
   stopped keeps its count.
8. With no duration goal the plan may not grow past the loaded workout's own length.
9. A hold range moves up only to the highest range loaded, and never above threshold heart rate.
10. An intervals block is neither extended nor shortened.
11. A proposal must name the latest summary sent.

⚠️ **`check:wiring` does not watch this file.** The gate's reach into `packages/` is
`TRAINER_COMMAND_SEAM`'s five modules, and this is not one. Its `@unwired` tag named #1244 and
went with it; it never held anything up. **#1244 did not add the validator to the seam**: the
five are what decides, encodes, paces and addresses a command, and a re-plan reaches none of them.
What it can reach is the workout player's plan, and what holds that wiring is
`apps/web/src/workout/replan-port.ts` (a `*-port.ts`, so `WIRE003` watches its four methods) and
`ride/controller.test.ts` §"#1244", which reads the simulated trainer.

### Re-plans during the ride: the device half (#1244)

ADR 0048 D-5 to D-10 on the device. A rider who switches re-plans on for a ride has a summary of
each block they finish sent to their instance; at most one proposal comes back; the device's own
validator accepts or refuses it; an accepted move waits for the next block, is shown and said in a
sentence the device composes, and can be dropped with *Keep the plan*.

| Part | Where | What it owns |
|---|---|---|
| The plan revision | `packages/domain/src/workout/player.ts` §`revise`, §`keepPlan`, §`plan` | the player keeps a revised timeline WAITING and starts reading it at the end of the block being ridden. It compares every segment before that boundary with the plan it is riding and refuses a timeline in which one differs, whatever the validator said. A pause, a lost link, a stop and a new start drop a waiting revision (D-8) |
| The wire | `apps/web/src/workout/replan-job.ts` | the one builder of the request (`replanInput`, `replanInputWithin`, `replanRequest`), the start, and the stream read to its one `result`. Every key that leaves is NAMED, a goal's as a block's and a summary's are. A request is held to the instance's 8 KB input budget by leaving out the oldest summaries. A proposal is handed on undecoded. Cancelling is #1102's `cancelJob`. A `departing` boundary (`privacy/boundaries.test.ts`) |
| The golden answer | `packages/domain/src/workout/fixtures/replan-result.json` | the `result` event's name and its data for a proposal, a kept workout and a failed job. `apps/instance` §`replan-jobs.test.ts` holds the real job's stream to it; `apps/web` §`replan-job.test.ts` holds the device's reader to it |
| The golden requests | `packages/domain/src/workout/fixtures/replan-request.json`, `replan-request-long.json` | two requests exactly as the device builds them. `apps/web` §`replan-job.test.ts` fails when the builder stops producing them; `apps/instance` §`replan-jobs.test.ts` posts the same files to the instance's real start and fails when it stops taking them, or when its template version is not the one in the file. The two apps may not import each other, so this is what makes a drift between the two hand-written halves of the wire a red test |
| The session | `apps/web/src/workout/replan-session.ts` | when a summary is sent, the one job in flight, when it is dropped, the call to `validateProposal`, the hand-over to the player, and P9's record. It holds no trainer and no writer |
| The words | `apps/web/src/workout/replan-disclosure.ts` (#1245), `replan-text.ts` | `replan-disclosure.ts` owns the switch's label, the disclosure under it and the control's name, and the privacy policy is held to it word for word. `replan-text.ts` owns what is said WHILE it happens: a move's sentence (a part for the move and a part for the reason), the status lines, the one sentence for a move a pause or a lost trainer discarded, and when `plan-changed` is said |
| The port | `apps/web/src/workout/replan-port.ts` | what the ride controller asks of the outside: is the device signed in, the sealed session, the rider's typed goals, their saved workouts. `sign-in-ports.ts` §`deviceReplanPort` builds the one production port |
| The wiring | `apps/web/src/ride/controller.ts` §`startWorkout`, §`beginReplans`, §`keepThePlan` | a session is made only for a workout started with the switch on and the rider's own two thresholds; it is ticked after the workout's own tick; it is stopped after the workout's session, so a release is never behind it |
| The reason | `apps/web/src/workout/replan-reason.ts` | whether this device can see, in what it sent, that a proposal's reason is so. A reason is the model's choice from a list; it is SAID only when this answers yes, and otherwise the move is said alone. Never a refusal. `goal-time-in-range` and `effort-check-in` are never said: the device sends neither. Nor is `on-plan`, whose premise spike 0022's rule R1 keeps the device from computing. Since #1329 the instance does not offer the three where they cannot be said (`apps/instance` §`analysis/replan-template.ts` §`offeredReasons`) |
| The screens | `ride/WorkoutPanel.tsx`, `ride/RideAnnouncer.tsx`, `game/GameView.tsx`, `game/hud/HudPanel.tsx` | the per-ride switch (off every ride and every workout) ABOVE the workout list (#1329) with #1245's disclosure: its headline under the switch, the other eight sentences under the list; *"Re-plans on"* beside the chooser's heading (outside its name) while the switch is on, the waiting sentence and *Keep the plan* on the Ride screen; *Switch re-plans off* beside *End workout* while a workout runs with re-plans on (`RideController.switchReplansOff` → `ReplanSession.switchOff`: nothing more is sent, a job in flight is cancelled, a waiting move is dropped, and it stays off for that workout); *Keep the plan* in the game HUD's actions while a move waits, on a row of its own (`GameTrainerPort.keepThePlan`, the controller's own `keepThePlan`); `plan-changed` through each screen's one region, for a move and for its discard. The HUD shows the move's sentence above *Keep the plan* on a tablet and not on a phone (#1324). ⚠️ The HUD draws no dotted outline: its strip is the last five minutes, with no plan ahead in it |
| The record | `packages/store` §`RideFacts.replans`, §`replansDropped`, `packages/domain` §`readReplanRecord` | every accepted and refused move, the rule and the time, and a move accepted and not ridden, kept with the ride and in the account export. ⚠️ A record that does not read is dropped and counted on the way in and skipped and counted on the way out: it never stops a ride being saved or read (`activity-store.replan-records.test.ts`, through the real store) |

**What is sent** is `replan-job.ts` §`replanInput` and nothing else: the plan's revision, the
summary's number, the block being ridden, the typed goals, the plan's blocks as shares with no
label, and one summary a block ridden (seconds, mean and highest heart rate, seconds in range for
a hold block, mean power as a share, mean cadence, a count of rescues). ⚠️ **The goal's
time-in-range target is withheld** (`goalsToSend`): spike 0022's rule R1, until the owner rules on
it. Only the instance's own model is asked (`REPLAN_SOURCE`); a hosted re-plan is not built.

**When.** As a block begins, for the blocks ridden so far, and no sooner than three minutes after
the last request (the controller keeps that time across the workouts of one ride and, since #1329,
across rides). A job out when control or the strap is lost (unpaired, or since #1329 paired but
with no live reading), or the rider presses Pause, is cancelled. Never as the cool-down begins, in a block of under thirty seconds, while paused,
during a stall rescue, without trainer control or without a live strap. **Nothing is sent twice, and a
failure is never followed at once**: the next request is the next block boundary, at least three
minutes on, whatever became of the last. A refusal on the list of PERMANENT ones
(`replan-session.ts` §`PERMANENT_REFUSALS`: `unauthenticated`, `validation_failed`, `rate_limited`,
`analysis_off`, `local_unavailable`, `hosted_unavailable`, `hosted_quota_used`,
`hosted_ceiling_reached`, `account_unconfirmed`) ends the asking for that workout, and so does a
sign-in this device no longer holds. One of them names its cause (#4019, ADR 0048's amendment of
2026-12-09): the hosted sign-up's hold, a 403 naming `account_unconfirmed`, shows
`REPLAN_ACCOUNT_UNCONFIRMED` in `REPLAN_UNAVAILABLE`'s place. The code under any other status is
not the hold, and is asked again at the next boundary.
Anything else — `job_running`, `unavailable`, a 5xx the tunnel relayed, a session that threw as it
was opened — is asked again at the next boundary. That is at most 20 requests an hour, under the
instance's 24.

**A long workout is bounded, not refused.** The instance reads at most 8 KB of input. The plan's
blocks and the goals are always sent whole; when the summaries do not all fit, the oldest are left
out (`replanInputWithin`). A plan that leaves no room for one summary is not asked about.

**A waiting move a pause or a lost trainer discards (D-8)** is gone from the screen in the snapshot
in which the plan ahead goes back: the session's `state()` is read against the player, not against
its own last tick, so the sentence, *Keep the plan*, the dotted outline and the lookahead change
together. One sentence says so (`replan-text.ts` §`REPLAN_DISCARDED`), shown until the block ends
and said once.

**A late answer is dropped.** A job still out sixty seconds after it was asked for, or thirty
seconds before the block ends, is cancelled and no longer listened to, and the validator refuses
the same proposal under P5 or P2 if it arrives between two ticks. Nothing is shown for either.

⚠️ **What this does not give.**
- **P9's record is synced as an item of its own, and the ride's other facts are not.** A ride goes
  to an instance as its activity file, which carries none of `RideFacts`. Since
  [#1315](https://github.com/openzigs/onyourleft/issues/1315) the record goes as an item of kind
  `replan-record` keyed by the ride's id (`instance/sync.ts` rule 11), and a pulled body is read
  whole by `readReplanRecord` before it is written. `workoutFinished`, `ghostRaced`, races and
  workout blocks are still synced by nothing.
- **P9's record survives a recovery only as far as the last checkpoint flush**
  ([#1328](https://github.com/openzigs/onyourleft/issues/1328)): the recording's header carries the
  decisions made so far, read entry by entry through `readReplanRecord` (one that does not read is
  dropped and counted, never the recording), so a decision in the last few seconds before a crash
  may be lost with the samples of those seconds.
- **A press of *Switch re-plans off* in the game is answered only by the control going**, with
  announcements off. Since [#1329](https://github.com/openzigs/onyourleft/issues/1329) the control
  is on the HUD (`GameTrainerPort.switchReplansOff`, the controller's own `switchReplansOff`) for as
  long as the workout has re-plans on. With announcements on, the HUD's one region says the Ride
  screen's answer once (`replan-text.ts` §`REPLANS_OFF`). With them off, nothing on the HUD says
  so, which is also true of *Keep the plan*.
- **The three minutes between requests outlive a ride but not the page.** Since #1329 stopping and
  starting a new ride does not reset them (`ride/controller.ts` §`replanLastAskedAt`). A reload
  does, and then the instance's own 24 an hour is the bound.
- **A rider in the game on a PHONE is not shown the move.** Since
  [#1324](https://github.com/openzigs/onyourleft/issues/1324) the HUD's actions show the move's
  sentence above *Keep the plan* on a tablet; on a phone (on its side or upright) the sentence gives
  way, because with the longest one the panel ran off the stage or over the rider, and the control
  stands alone. The sentence is said there with announcements on.
- **Once switched off mid-workout, re-plans do not come back on for that workout.**
- **No test here reaches a model or a trainer.** The instance is a scripted one
  (`replan-testing.ts`) and the trainer the #44 simulator. The round trip on the owner's instance
  and a real trainer is [validation 0004](validation/0004-heart-rate-hold-and-re-plans.md) Part B.
- **The template's version, the keys and the limits are still written twice**, once in each app.
  The golden requests above hold the two together; they do not make them one.

### The camera seam: one port, one consent, and where each guarantee is actually kept

[#382](https://github.com/openzigs/onyourleft/issues/382) built the camera, and
[ADR 0029](adr/0029-camera-imagery-as-a-data-class.md) is the document every part of it implements.
Owner decision D-C on [#377](https://github.com/openzigs/onyourleft/issues/377) is why there is
exactly one of everything here — *"ONE camera-capture pipeline and ONE consent flow, built once,
used by both"* — and `boundary.test.ts` is what keeps that a fact, because **`check:wiring` cannot
catch a duplicate: two wired modules are both wired.**

| Part | Where | What holds it |
|---|---|---|
| The port (D-1) | `apps/web/src/camera/camera-port.ts` — availability, request, start, capture, stop | the `*-port.ts` suffix puts it in `check:wiring`'s watched set (§4j); `boundary.test.ts` asserts it is the only one |
| The consent (D-5) | `consent.ts` — a pure decision, two independent answers, and D-5's sentence **verbatim** | `consent.test.ts` reads `docs/adr/0029-…` off disk and compares word for word. An ADR body is never edited in place, so a difference means the code changed |
| The camera being **off** by default (D-2) | `session.ts` §`CameraController.turnOn` refuses **without calling the port** | `session.test.ts` asserts the port recorded no call — an assertion a disabled-button test cannot make |
| Stripping at capture (D-9) | `browser-camera.ts` §`canvasFrameGrabber` re-encodes from pixels; `frame.ts` §`capturedFrame` **refuses** bytes that carry a marker | `frame.test.ts` for the refusal; `shell.browser.spec.ts` §"the camera, in a real engine" for the re-encode, against Chromium's synthetic camera |
| No frame in any message (D-8) | `notice.ts` — five fixed sentences, no interpolation, and the platform's own error discarded at the adapter | `notice.test.ts`, `browser-camera.test.ts` §"never carries the platform's own message", `CameraView.test.tsx` |
| The live indicator (D-5) | `indicator.tsx`, rendered by `AppShell` **above the router and through a ride** | `indicator.test.tsx` both directions; `indicator-style.test.ts` for the stacking order; `shell.browser.spec.ts` §"the live camera indicator" for the scroll and the hit test |
| The quality rung | `game/quality.ts` §`QualitySettings.capture` — given up on the first step down, before any frame rate | `quality.test.ts` §"#382", stated as an order between two derived indices rather than a rung number |
| The per-ride keep (D-2) | `camera/keep.ts` — off on construction, off again at every camera switch-on, persisted **nowhere** | `keep.test.ts` over the round-trip harness, including a source scan for a global "always keep" |
| The record (D-1) | `packages/store` §`CameraFrameRecord`, schema version 10 — its own table, no `activityId` and the gap stated | `camera-frame-store.test.ts`, `activity-store.scoping.test.ts`'s derived probes, `activity-store.erasure.test.ts`'s derived table list |
| The side camera's phone (#528, [ADR 0033](adr/0033-side-camera-link.md) D-3, D-5, D-7, D-8) | `camera/side-camera.ts` — the session: framing, filming on the tablet's *start*, and **stopped at 30 s on the phone's own timer** when the link is lost, with a countdown; `side-camera-link-port.ts` — what the phone needs from #529's link (⚠️ this cell said the link did not exist yet; since #529 it does, in the row below, and the port gained `connecting` and `ended`); `framing.ts` — the reference as numbers, the check and its three tolerances with their provenance, the guide outline; `views/SideCameraView.tsx` at `#/camera/side` — the consent with D-5's bystander sentence **and** ADR 0033's 30-second sentence on this device, the live preview with the guide and last time's ghost, the full-screen sign and one stop control | `side-camera.test.ts` asserts the camera's own `stopCamera` at 30 000 ms and not at 29 999, over a real `CameraController`; `framing.test.ts` holds every tolerance from both sides; `SideCameraView.test.tsx` and `.a11y.test.tsx` for the four states; `browser/sidecamera.browser.spec.ts` for the sign's dominance and the one 44 × 44 control at five phone viewports, with a control |
| The side-camera link (#529, [ADR 0033](adr/0033-side-camera-link.md) D-1, D-3, D-4, D-5, D-9, D-10) | `camera/side-link-transport.ts` — **the one naming of the platform's peer connection**, pointed at `{ iceServers: [] }` and nothing else; `side-link-sdp.ts` — the few fields of a description read out, and the other end's description **rebuilt** from checked fields so nothing a peer wrote reaches `setRemoteDescription`; `side-link-code.ts` — the two QR codes' format (`OYLSIDE1{…}`), an unknown field refused, D-4's candidate rule as `addressSpaceOf` behind a bracketing adapter, TCP candidates left out by the encoder, names-only codes NOT refused; `side-link-messages.ts` — D-3's two columns and nothing else; `side-link.ts` — both ends: the one-time secret as the phone's first message, a 1 s heartbeat and **3 s of silence is link lost**, acknowledged `start`/`stop` reported `unacknowledged` after 3 s, a graceful channel close before the connection; `side-pairing-port.ts` — where a pairing comes from, and the tablet's end, held by the port so it outlives the Camera screen — once answered; an **unanswered** offer is voided when the Camera screen closes (D-4), and expires after five minutes if the screen is left open; `side-link-qr.ts` — `uqr` to draw, `jsqr` to read, **loaded with `import()` only when a code is shown or read** (`PairingCode.tsx`, `session.ts` §`readPairingCode`), so neither library is in the entry chunk (#550's review); `views/SideCameraControl.tsx` on the Camera screen, and pairing inside `views/SideCameraView.tsx`. ⚠️ **Since #557** the tablet reads the phone's code with its FRONT camera and shows `camera/ScanViewfinder.tsx` while, and only while, it reads (ADR 0033's 2026-09-26 amendment); the pairing holds a screen wake lock from the offer to its end (`side-link.ts` §`SidePairingOptions.screenLock`), taken again each time the page comes back into view since #566's review, because the platform lets it go whenever the page is hidden (`game/hud/wake-lock.ts` §`browserScreenLockSource`, which the ride's lock shares); and a pairing the phone closed after *Stop filming* on the tablet is reported as ended on the tablet | `side-link.test.ts` pairs both ends through the real codes over `testing.ts` §`sidePeerNetwork` and **drives the drop at both ends** — the tablet says *link lost* at 3 s, the phone's camera stops at 30 s; `side-link-code.test.ts`, `side-link-sdp.test.ts`, `side-link-messages.test.ts`, `side-link-transport.test.ts` (D-9 step 3); `no-network.test.ts` (D-9 steps 1 and 2); `browser/sidelink.browser.spec.ts` pairs two real peer connections in the pinned Chromium. ⚠️ **Not run on two devices by this change** — spike 0012 measured the configuration, not this code |
| The side camera during a ride (#551, [ADR 0033](adr/0033-side-camera-link.md) D-5, the owner's ruling on #527) | `ride/side-camera.ts` — pure: the ONE line a ride shows (filming, stopped, **link lost**, and on-but-not-filming, stopping, a stop the phone did not confirm, a session that ended some other way), whether *Stop side camera* is offered (while the phone films or the link is lost, and not once the pairing has ended), and the one sentence said when the link goes — **when it goes, never on a first render and never again every frame**; `ride/useSideCamera.ts` — reads `side-pairing-port.ts` §`currentSideCamera` on every render rather than holding it; `ride/SideCameraOnRide.tsx` on the Ride screen; `game/hud/HudPanel.tsx` §`sideCamera` in the HUD's actions panel as one row with a 44 px stop, and **a lost link in the notice slot** (`GameView` §`notices`) — the steady line is NOT in the notice slot, because on a phone a notice takes the route panel's cell (#437). The sentence goes through the screen's ONE region (`game/hud/announce.ts` §`side-camera-lost`, ranked below the climb and above every reading, and **spoken with announcements off**, as the Camera screen's `role="status"` was); no second live region, and **no picture**: nothing on the ride's path reads the pictures' channel or the analysis | `ride/side-camera.test.ts` (including a source scan for the pictures' names); `game/side-camera-hud.a11y.test.tsx` and `ride/side-camera-ride-screen.a11y.test.tsx` through the real `AppShell`, counting the lost link at the announcer's entrance; `game/hud/announce.test.ts` §"#551"; `browser/ride-conditions.browser.spec.ts` §"a ride with a side camera paired" at every overlay viewport, with a control. ⚠️ **Sounds on AND a side camera together did not fit a phone's actions panel** — each alone fits, together the panel was 228 px on a Mac and ran off the stage at 736×360 and onto the rider at 360×800 and 360×752 ([#576](https://github.com/openzigs/onyourleft/issues/576)). Since #576, on a phone on its side the side camera's row is lifted by anchor positioning into a panel of its own in the LEFT column, above the route panel; upright, it SHARES a row with the sound controls and *Mute sounds* shows "Mute"; tablets are unchanged. `theme.css` §"SOUNDS ON AND A SIDE CAMERA PAIRED" records what gives way, and `ride-conditions.browser.spec.ts` §"with sounds on" measures it with a control that puts the old stacking back. ⚠️ **A lost link that ENDED the pairing is the actions panel's line, not a notice** (#577's review): it is terminal, so a notice could never be acted on or retired and would hold a phone's route cell for the rest of the ride — `side-camera.ts` §`sideCameraLostNotice`. A Trainer fault is listed above the camera's notice, in `announce.ts`'s order. The stop is **44 px, the mute's size, not the HUD's 72**, because a 72 px stop did not fit a 736×360 phone on the CI runner's fonts even alone (`HudPanel.tsx` §`sideCamera`) |
| The side camera's pictures, and the pose model on the tablet (#530, [ADR 0033](adr/0033-side-camera-link.md) D-3, D-5, D-6, D-7, D-10) | `camera/side-link-pictures.ts` — one picture on the `frames` channel (unordered, no retransmission): nine bytes of header — a version, a sequence number, milliseconds since filming began — and a JPEG, and the refusal of anything else, a picture carrying a metadata marker included; `side-camera.ts` — the phone takes a 256-pixel picture (`browser-camera.ts` §`videoSidePictureSampler`, through `frame.ts` §`capturedFrame`) every 200 ms while filming **and connected**, one at a time, and drops one taken as the link went; `side-link.ts` — both ends of `frames`, the connection's own `maxMessageSize` read before a send, one picture in flight; `side-analysis.ts` — on the tablet, **each picture looked at as it arrives and dropped**, at most one waiting (the newest), **pose numbers kept keyed by sequence and milliseconds only**, the framing check against the stored reference and the verdict sent to the phone, this session's placement stored as the next reference **only when its check was `matches` or there was none yet (`no-reference`)** — #388's owner ruling, `REFERENCE_MOVES_ON`, so a tripod that creeps each session is still caught; `pose-estimator.ts`, `pose-worker.ts`, `pose-landmarks.ts`, `pose-runtime.ts` — MediaPipe Pose Landmarker lite on the CPU in a module worker (spike 0010 §7's candidate), the near side's nine landmarks at visibility ≥ 0.5, the weights committed in `public/pose/` (`ASSETS.toml`, ADR 0031 D-1) and the runtime copied from the pinned package by `tools/pose/pose-runtime-plugin.ts`, **`pose/` excluded from the precache**; `pose-fence.ts` — ⚠️ **the worker refuses every request off its own origin, because `@mediapipe/tasks-vision` posts usage logs to `odml.pa.googleapis.com`** unless stopped; `views/SideCameraControl.tsx` — counts and the framing check, never a picture | `side-link-pictures.test.ts`, `side-camera.test.ts` §"the pictures", `side-link.test.ts` §"pictures", `side-analysis.test.ts`, `pose-*.test.ts`, `precache.test.ts` §"the side camera's pose model", `no-network.test.ts` §"the pose worker's network fence"; `browser/pose.browser.spec.ts` runs the real worker on a CC0 photograph of a rider (a pose), a blank picture (nobody) and noise (unreadable), and watches every request — **measured red with the fence removed**, naming the Google host; `browser/sidelink.browser.spec.ts` sends three real pictures across. ⚠️ **Not built: the rider's own computer as the analyser on this path** (ADR 0033 D-11, [#553](https://github.com/openzigs/onyourleft/issues/553)), **Not run on the tablet in this build** — spike 0010 measured the model and delegate, not the module runtime inside the APK ([#554](https://github.com/openzigs/onyourleft/issues/554)) |
| The side camera's pictures sent to the rider's instance, sealed (#1106, [ADR 0050](adr/0050-side-camera-pictures-to-the-riders-instance-sealed.md), accepted on the owner's decisions of 2026-10-12) | **On the tablet**: `camera/instance-pose.ts` — two switches off by default (the instance; under it, a hosted service **named** by the host of the rider's own key), the one builder of the body (`picture`, `source`, and for a hosted model `endpoint`, the origin consented to), a picture carrying metadata never sent, a sealed session or nothing sent, one at a time and no faster than one a second, and a stop that says why; `side-analyser.ts` — the instance, the rider's computer (still here until #1103) or the tablet, one place at a time; `instance/hosted-service.ts` — which service the rider's key is for, asked sealed and only on a press; `views/SideInstancePictures.tsx`. **On the instance**: `camera/routes.ts` — `POST /v1/camera/side-pose`, sealed on every instance, a keyless one included; `camera/side-pose.ts` — the caller's own picture to the local picture model (`OYL_INSTANCE_PICTURE_MODEL`) or to a hosted model on the caller's OWN key when the consent's origin is the key's, one an athlete at a time, **handed no store and no log**; `camera/picture.ts` — a JPEG of at most 64 KiB with no metadata marker; `camera/hosted-pictures.ts` — the one builder of a picture's hosted connection, with the one fixed question; `analysis/model.ts` — the look itself, and `model-without-pictures` | `camera/instance-pose.test.ts`, `views/SideInstancePictures.test.tsx`, `instance/hosted-service.test.ts`, `camera/instance-pose-policy.test.ts`; `camera/no-picture-reachable.test.ts` §"a picture reaches an instance by one path", `privacy/no-network.test.ts` §"through the one instance module", `privacy/boundaries.test.ts`; on the instance `camera/side-pose.test.ts` (sealed through the real listener: the database and every log line read after a picture), `camera/hosted-pictures-seam.test.ts`, `camera/picture.test.ts`, and `tools/side-picture-round-trip.test.ts` through `startInstance` itself. ⚠️ **Not run with a picture of a rider, a real camera's picture, the tablet, or the tunnel.** Four real models were asked about a drawn picture of nobody on 2026-10-12, through a loopback instance ([spike 0025](spikes/0025-side-camera-pictures-through-the-instance.md) §8): two local ones and DeepSeek's took it, a text-only one was refused as `model_without_pictures` |
| The side camera's post-ride report (#388, [ADR 0030](adr/0030-what-the-app-may-say-about-a-body.md) D-1–D-8, ADR 0033 D-6) | `camera/side-report.ts` — pure: the session's pose numbers in, **sentences** out, comparing the first third of the session with its last third on the same camera, **sagittal only** (torso, knee at the bottom of the stroke, elbow, head fore and aft, fore and aft on the saddle), each threshold a named provisional constant; `ObservedChange` with degrees is computed by `observedChanges` and **rendered by nothing** while `MEASURED_SPREAD_DEGREES` is absent (#385); `camera/side-report-wording.ts` — **every sentence**, each worded "possibly", no number, the one vocabulary file ADR 0030 D-8 asks for; `camera/side-report-port.ts` + `side-report-keeper.ts` — which ride the session filmed (the one saved while it was open, or after it ended while that ride was under way; a ride must have been seen under way) and the save; `detail/SideCameraSection.tsx` — the **Side camera** section on the ride's own page, only for a ride with a report, rendering only sentences the vocabulary file can produce, with an explicit *nothing to show* and no control; `packages/store` §`SideCameraReportRecord`, schema version 12 — sentences only, keyed by the activity, read by athlete and activity, in `deleteActivity`'s and `deleteAthlete`'s cascades, `ERASE_REMOVES` and each ride's manifest entry | `side-report.test.ts` (one posture change at a time, mirrored), `side-report-keeper.test.ts` (against the real store), `side-camera-report-store.test.ts` with `lastSentenceDroppedReportStoreFactory`, the derived scoping probe and erasure table list, `SideCameraSection.test.tsx` and `.a11y.test.tsx`, `export-everything.test.ts`, `erase-device.test.ts`; **`camera/no-absolute-angles.test.ts` — the gate: no string in `apps/web/src` renders a degree sign, the word, a `'degree'` formatter or a frontal-plane word, three non-body exemptions each pinned to its text**; `camera/side-report-safety.test.ts` — the report path's import closure reaches no trainer module. ⚠️ **No number and no cross-session sentence**: numbers wait for #385's measured spread, and a comparison with an earlier session needs retained pose numbers, which the owner put out of scope. A green scan is not evidence ADR 0030 was followed (D-8) |
| A model's write-up on the ride's page (#804, #805, [ADR 0035](adr/0035-model-written-ride-write-ups.md)) | `detail/RideWriteUpSection.tsx` — a section on **every** ride's page, **below** `SideCameraSection` and never in place of it (ADR 0035 D-3): the saved write-up, the ask control (`ride-analysis/InstanceWriteUpControl.tsx`, #1102: a write-up is asked of the rider's instance only since #1103, which removed #804's device ask) and every state — in a browser that cannot hold an instance sign-in, one sentence and no request (the fallback); with no instance, one sentence and a link to the Connect screen; nothing asked; running (the ask control `aria-disabled`, still in the tab order); written (ADR 0035 D-9 A's framing above the text, then the source, whether the pose summary went and which sections are missing, all in words); withheld; failed or cancelled, with the reason **above** an earlier write-up that says it is the earlier one (the owner's ruling of 2026-09-29: only a written run replaces the saved one); a row this build cannot read. `detail/write-up.ts` — every sentence (app text under ADR 0030), and `shownWriteUp`, which runs a **saved** row through `packages/analysis/src/screen/write-up-screen.ts` §`screenSavedWriteUp` again before a word is shown, because a row can be hand-edited. `detail/load.ts` §`readWriteUp` reads it with the overview (`DetailStore.getRideWriteUp`, never throwing) and again after a written run. The text is **one React text node** in a `<blockquote>` with `white-space: pre-wrap` and `overflow-wrap: anywhere` — never markup, never a link | `write-up.test.ts` (wording A pinned against the ADR, B and C withdrawn by #1103 and found in no production module, the re-screen, the source scan for markup), `RideWriteUpSection.test.tsx` (literal `<b>`, markdown, `javascript:` and a URL; the look-alike pairs by their words; the fallback), `.a11y.test.tsx`, `instance-analysis-wiring.test.tsx` (the real shell and store over a scripted instance), `routes.a11y.test.tsx` and `kept-visible.a11y.test.tsx` over the populated fixture, and `reflow.browser.spec.ts`, whose populated fixture carries a long write-up with an unbreakable string — removing `overflow-wrap` scrolls it 699 px sideways at 320 px. ⚠️ A write-up saved by the device's own paths before #1103 still renders, screened, with its source in words |
| The framing reference (#528, ADR 0033 D-7) | `packages/store` §`FramingReferenceRecord`, schema version 11 — keyed by the athlete, numbers only; in `deleteAthlete`'s cascade, `ERASE_REMOVES` and the account manifest. its production writer is #530's `camera/side-analysis.ts`, which also records `check` — whether that session's framing check passed (`matches`, `differs`, `no-reference`, `not-checked`; absent means not recorded and fails closed), so #388 compares two sessions only on `matches` | `framing-reference-store.test.ts` with `firstReferenceStoreFactory`, the derived scoping probes and erasure table list, `export-everything.test.ts`, `erase-device.test.ts` |
| The export (D-3) | `transfer/export-everything.ts` §`CameraManifest` — every kept picture as its own file, untrimmed, named in the manifest with what an activity file cannot carry | `export-everything.test.ts`, including that no ride file contains the picture's bytes |
| The erase (D-4) | `transfer/erase-device.ts` — `ERASE_REMOVES` names the pictures **and everything derived from one** | `erase-device.test.ts`, reading back through a fresh connection |
| The walk's blindness (D-9) | `privacy/boundaries.ts`'s header, and it is an acceptance criterion rather than a courtesy | `boundaries.test.ts` §"the walk cannot see inside image bytes", which demonstrates it rather than describing it |
| The one network call (#387, D-6, D-7, D-8, D-10) | `camera/analysis-port.ts` the seam; `analysis-endpoint.ts` nothing by default and only an address on the rider's own network; `analysis-transport.ts` a `POST`, no cache, no credentials, **no redirect**, no referrer; `analysis-response.ts` the answer as untrusted input; `useAnalysis.ts` the deadline, and the words dropped before anything renders | `privacy/no-network.test.ts` permits exactly one `fetch`, in that one file, with fixtures that go red for any other; `analysis-session.test.ts` for "no configuration, no request"; `analysis-safety.test.ts` for the trainer; `analysis-boundary.test.ts` for the transport types; `shell.browser.spec.ts` §"the rider’s own computer, in a real engine" for the origin |
| Presence (#390) | `camera/presence.ts` — two 32 × 24 brightness grids 150 ms apart, compared and dropped, every two seconds; `present`, `absent` after 15 s of unbroken stillness, or `unknown`. Through the **same** session and consent, off at every switch-on, and given up on the ladder's first step down (`quality.ts` §`QualitySettings.presence`) | `presence.test.ts` for the three states; `presence-session.test.ts` for the one port, the one consent and the indicator; `boundary.test.ts` holds the grid inside `camera/`; `game.browser.spec.ts` §"what a presence check costs" publishes the combined cost |

⚠️ **The camera never pauses a ride — it takes movement away, and the recording engine pauses.**
Before [#390](https://github.com/openzigs/onyourleft/issues/390) the ONE thing that paused a ride on
its own was `packages/domain`'s recording engine, when no reading had counted as movement for
`recording/channels.ts` §`DEFAULT_AUTO_PAUSE_AFTER_SECONDS`; and an ERG-mode trainer holding a target
at an empty bike reports the speed of its own flywheel, so a ride went on accumulating while the
rider was off getting a drink. That is still the one pauser. The camera's answer reaches it through
`channels.ts` §`presenceAwareMovement`, which the recorder uses as its movement predicate: while the
camera is sure nobody is there no reading is movement, and the engine pauses after its own interval,
with its own `automatic` reason, and is woken by its own rule when the rider comes back. `unknown` —
a dark room, a throttled phone, a camera that is off — changes nothing. The ride controller hands the
port (`ride/presence-port.ts`) to every recorder it builds or recovers and does nothing else with
it; `recording/one-pauser.test.ts` holds that line by line, because a controller that already has a
`pause()` is one `if` away from being a second pauser — and, since
[#516](https://github.com/openzigs/onyourleft/issues/516), enumerates every production `.pause(` and
`.resume(` call so a second pauser is red whatever vocabulary it uses.

⚠️ **The camera's answer can ease a trainer, and #390's pull request said it could not.** The
engine's pause pauses a running workout, and a paused workout writes the machine's own Supported
Power Range minimum (#441's ease). So `absent` reaches the trainer as one Set Target Power at the
floor; `unknown` and `present` write exactly what a ride with no camera writes; and no answer raises
a target, sends a Stop or a Reset, or requests control — `ride/controller.test.ts` §"#516" holds all
of that as octets on the #44 simulated trainer. The direction is allowed because it is the safe one
and the one every other pause already sends. It is also why a **false** `absent` matters: a frozen
picture (a muted track, a stalled webcam, a hidden tab) used to read as a still room, so
`presence.ts` §`observePair` now reads a pair of one frame as `unreadable`, and `browser-camera.ts`
refuses a sample from a muted track or a hidden page.

### The one network call: a picture to the rider's own computer (#387)

⚠️ **Until #387 this client contained no network primitive at all, and a reviewer who remembers
`no-network.test.ts` asserting that is reading the old file.** The owner amended the promise on
2026-09-23 (ADR 0029 §Amendments, Q1) to *"no network except a local endpoint the rider configured and
switched on"*, and #387 built exactly that and nothing wider. `docs/privacy-policy.md`,
`apps/mobile/src/android/data-safety.ts` (Photos and videos: collected, optional, not shared) and the
About page changed in the same pull request.

**The new origin, reconciled with the old ones.** Before #387 the only origins this client could
contact were its own and a configured basemap host — `map/basemap.ts` §`styleOrigins` for what is
declared, `map.browser.spec.ts` for what is contacted. The analysis adds exactly one more: **the
address the rider typed**, which is not in the map's context (the style names no analysis address,
and the transport names no map), so neither of those gates changed. It has its own pair instead:
`analysis-endpoint.ts` decides what may be declared — only an address that is on the rider's own
network **by its spelling**, and nothing by default — and `shell.browser.spec.ts` §"the rider’s own
computer, in a real engine" records every request a real Chromium makes and requires the only one
leaving the harness origin to be the one `POST`, with a control that configures nothing and must
contact nothing.

**The transport decision, restated where the code is**, because ADR 0029 D-6 is where it was made
and a module header is where a change would be proposed:

| Transport | Ruling |
|---|---|
| Plain LAN | **the default** — the phone and the machine are in the same room during an indoor ride. ⚠️ Plain `http:` is **not encrypted on the way**, and the rider-facing document says so |
| WireGuard-class overlay (Tailscale, NetBird, WireGuard) | **permitted** for the remote case; the relay forwards ciphertext. Its `100.64.0.0/10` peers are accepted by the address rule, and nothing else is needed |
| **Cloudflare Tunnel** | ⚠️ **rejected for this payload, by name** — Cloudflare terminates TLS at its edge, so a photograph of the rider at home would be plaintext on a third party's infrastructure on every capture. The address rule refuses its public names anyway |
| WebRTC | **out for this path.** ⚠️ The reason given here until #527 was that WebRTC *"needs signalling infrastructure, which is a server (owner decision D6)"*. That is not true of two devices in one room: [ADR 0033](adr/0033-side-camera-link.md) supersedes ADR 0029 D-6's WebRTC row for the **side camera**, where the offer and answer cross by QR code and no ICE server is configured. The rider's computer is not a browser peer, so this path is unchanged |
| A hosted model (D-7) | ⚠️ **not built.** The owner's sentence says *local*; ADR 0029's amendment leaves whether the policy may gain a second exception to the owner. The address rule refuses a public address, so a rider cannot reach one by typing its URL |

⚠️ **Unverified on a device**: Chromium relaxes mixed content for a private-IP or `.local` target
once its Local Network Access permission is granted, and the transport annotates each request with
`targetAddressSpace`; whether the Android shell's WebView (`allowMixedContent: false`) reaches a
plain-`http:` LAN address at all has not been measured. `docs/analysis-on-your-own-computer.md` says
so to the rider.

⚠️ **The interface and both implementations are in `apps/web`, and that is docs/agents/game.md §4h rather than
an oversight.** `apps/mobile/capacitor.config.ts` sets `webDir: '../web/dist'`, so a capture
pipeline under `apps/mobile/src` would typecheck, test green and never be copied into the APK — and
`apps/web` already depends on `@onyourleft/mobile`, so the reverse dependency would be a workspace
cycle. The shape is `support/shell-support-port.ts`'s: the shell supplies what only Android knows,
as data.

⚠️ **The most sensitive row this program stores is normally absent.** ADR 0029 D-2 discards a frame
after it has been looked at unless the rider turns on that ride's keep, and the switch is off every
time — so the ordinary state of a device is one with no pictures on it at all. D-11 rests on that
rather than on an access control this program does not have anywhere: a housemate scrolling the
library meets no photograph because there is nothing to meet, and where a rider did keep some, the
only screen that names them shows **a count**.

⚠️ **What this seam cannot see is what `privacy/boundaries.ts` cannot see.** `coordinatesIn` walks a
JavaScript structure for finite numeric `latitude`/`longitude`; an Exif GPS IFD is bytes, so a
boundary declared over a payload containing a frame is **green for a reason unrelated to the frame**.
That is why D-9 puts the rule at capture and why the check on it is a refusal rather than a walk.

### The instance: one handler, two adapters, and a contract generated from the code

[ADR 0036](adr/0036-a-self-hostable-instance-server-now.md) lifted owner decision D6 and put a server
in this repository as `apps/instance`; [ADR 0037](adr/0037-instance-runtime-hosting-and-transport.md)
decided how it is built. [#767](https://github.com/openzigs/onyourleft/issues/767) scaffolded it and
[#36](https://github.com/openzigs/onyourleft/issues/36) gave it an API contract and an error model.
**What it does today is small on purpose**: five metadata routes, and — since #855 (#772, #773,
#774) — the identity routes under `/v1/auth/`, which a handler serves only when it is HANDED an
identity service over a store. ⚠️ **Since #780 the Node entry point opens the store and serves
rooms**, and a reviewer who remembers "a running instance still answers the metadata alone" is
reading the old paragraph: `src/instance.ts` opens the store (never migrating it — the deploy's
`migrate` step does, #791), hands the handler the accounts on it, and serves room sockets through a
router and one room-worker process per core (`src/room/node/`, below). ⚠️ **Since
[#784](https://github.com/openzigs/onyourleft/issues/784) and
[#785](https://github.com/openzigs/onyourleft/issues/785) a rider makes and joins rooms from the app**
— private ones only (see "A rider's room" below); an operator can still open one with
`node src/operator/cli.ts room-open`. The first deployment and its runbook are
[`self-hosting/home-machine.md`](self-hosting/home-machine.md) and
[`operating-an-instance.md`](operating-an-instance.md). Since #881 (#37, #38, #776, #35) the
sync routes exist too, served only by a handler handed a sync service over a store and a blob store
(see "Sync" below), which the entry point does not hand it yet.

**The device is canonical and a rider with no instance loses nothing** (ADR 0036 D-3). Nothing in
`apps/web` or `apps/mobile` imports the instance, and nothing may: a client reaches it over the
network through one module (#777), which is the one `no-network.test.ts` will admit.

```mermaid
flowchart LR
  subgraph apps/instance
    main[src/main.ts<br/>resolve hook, then serve.ts] --> inst[src/instance.ts<br/>store, accounts, router]
    inst --> listener[src/node-listener.ts<br/>node:http adapter]
    inst --> router[src/room/node/router.ts<br/>a worker per core, #780]
    router -->|socket handle over IPC| worker[src/room/node/worker.ts<br/>ws + room-host.ts]
    worker --> core
    listener --> handler[src/handler.ts<br/>Request to Response]
    handler --> routes[src/routes.ts<br/>the route table]
    routes --> spec[src/openapi.ts<br/>generates openapi.json]
    handler --> errors[src/errors.ts<br/>the one error shape]
    handler --> log[src/log.ts<br/>no body, token or coordinate]
  end
  core[src/room/core/<br/>the room core, #779]
  do[src/room/durable-object/<br/>Durable Object adapter, #781<br/>not deployed] --> core
  do -.->|whether it also mounts the handler is #790's| handler
  docker[Dockerfile<br/>first deploy, #807] --> main
```

**One fetch-style handler, thin adapters.** `createHandler` is a `Request → Response` function and
names nothing from Node, so the Node listener that fronts it today and the Durable Object adapter
(#781) mount the same code (ADR 0037 D-2). Every rule — the body limit, routing, the error shape,
the log — is the handler's, so two adapters cannot disagree about any of them.

**Any origin may read an answer, and none may send a credential (#777).** A rider's app is
never on the instance's origin — a browser tab, the Android shell's `https://localhost`, a
developer's `http://localhost` — so without CORS a browser would refuse to hand the app any answer.
Every response carries `Access-Control-Allow-Origin: *`, and an `OPTIONS` preflight to a path the
route table serves answers `204` with that route's own methods (anything else is the usual
`not_found`). `*` is safe here and only here because the instance reads **no cookie**: a session is
a bearer token in `Authorization`, and `Access-Control-Allow-Credentials` is never sent, so a page
the rider happens to visit cannot act as them. ⚠️ Two things follow for the deployment (#807), not
for this code: behind a Cloudflare Tunnel every client arrives as cloudflared's loopback, so the
per-address rate limits in `auth/identity.ts` become one shared bucket until the listener reads
`CF-Connecting-IP`; and a public page calling an instance on `http://localhost` may, in Chrome,
also need `Access-Control-Allow-Private-Network` on the preflight.

**`GET /instance` answers the operator's name for it** — `OYL_INSTANCE_NAME` (`.env.example`),
refused at start-up if it holds a control, bidirectional or invisible character, or `null` when it
is unset. The instance never makes one up: the Connect screen says "This instance has no name"
instead.

**The Durable Object adapter mounts the room core, not the handler — so far.**
[#781](https://github.com/openzigs/onyourleft/issues/781) built it: one object per room, every
socket through the Hibernation API, the tick as a storage alarm that is not re-set once a room stops
running, and a lobby that survives eviction by replaying a log of the core's own calls. Whether the
managed platform hosts rooms only or the whole instance is left to #790 (ADR 0037 D-2), so nothing
routes HTTP to it and there is no production Worker entry. It is **deployed nowhere**; it runs under
a local `workerd` in `test:workerd` (`docs/agents/commands.md` §4a). `src/room/conformance.test.ts` drives the
core directly and every adapter with one script and requires byte-identical text on every socket —
#780's Node adapter, over real `ws` sockets, is in that file since #780.

**The Node adapter serves the rooms** ([#780](https://github.com/openzigs/onyourleft/issues/780)).
The HTTP process accepts a socket at `GET /v1/rooms/{roomId}/socket`, refuses it before any room
state changes when the instance is not ready (503) or the room is unknown (404), and otherwise places
the room on a room worker — by a hash of its id over the workers alive, then by a table, so one room
is never split — and hands the socket over as a handle. The worker completes the WebSocket handshake
(compression off unless the operator turns it on, Q16), looks a hello's ticket up once in the HTTP
process's book, runs the room's 1 Hz tick, lets go of a client that stops reading, and pings every
socket for the tunnel. Results are handed back to the HTTP process — the one writer (ADR 0037 D-5) —
as each becomes final. A worker that dies has its rooms' sockets closed `1011 room-lost` by the
router, which keeps an unread copy of each, and a new worker takes its place.

**A rider's room** ([#784](https://github.com/openzigs/onyourleft/issues/784),
[#785](https://github.com/openzigs/onyourleft/issues/785)), `src/rooms/`. `POST /v1/rooms` makes a
**private** room — a group ride or a race — on the creator's own route: its GPX, relayed by the
SHA-256 of its bytes to the room's members, and the course (a length and grade steps) the room
re-simulates it on. No field makes a room public: public rooms wait for #907, #910 and #911 (ADR 0028
D-6.4). The room's **code** is 75 bits (fifteen symbols of Crockford's base 32) from the CSPRNG,
shown once to its creator and stored only as its SHA-256; `POST /v1/rooms/join` takes it in a body,
never a path, and is rate-limited per athlete and per address, right or wrong. A member —
the creator, or an athlete who joined by the code — is the only one ticketed into the room
(`auth/identity.ts` §`ticket`) or handed its route. **A race is started by its creator alone**,
seated and connected in it — the owner's ruling of 2026-09-30, which reverses #785's first rule
("any rider seated and connected: a room has no leader, ADR 0028 D-7.2"). The instance reads the
creator from `room_member` into the room's plan (`room/room-plan.ts` §`RaceStarter`) and the room
itself refuses anybody else (`room/node/room-host.ts` §`start`); a room an operator opened with
`room open` has no creator, and any rider seated and connected in it may start it. The client
offers *Start the race* to the rider who made the room and says to everybody else who will. The
room tells every seated rider how long its
countdown is (`@onyourleft/protocol`'s `countdown`: a duration, never an instant). A rider's result
is written as they cross the line (#807's amendment) with their place, time, mean W/kg and the
durations of any ceiling they breached (`room/core/ceilings.ts`); `GET /v1/rooms/{roomId}/results`
answers the race's riders only and only once the room has said the race is over
(`room_course.race_finished_at`, set from the Node adapter's `onRaceFinished`; ADR 0028 D-7.7 held
by the instance, not only the client), built by ONE function, `rooms/publication.ts` §`publishRace`,
which has no watts to publish (ADR 0028's 2026-09-22 amendment). A room that is over is never opened
again, and its route is deleted from its own blob store (the blob directory's `rooms/`, outside the
synced files and outside a backup) unless another open room rides the same bytes. A room is over
when a worker lets go of a finished race or a group ride past its empty grace; when the rooms'
sweep (as the instance opens, then every ten minutes) finds it ridden by nobody a day after it was
made, a race that had started held by no worker (a restart interrupted it), or its creator gone; or
when its creator erases their account — `DELETE /v1/account` ends their rooms before their rows go.
A joiner leaves a room whose `welcome.routeRef` is not the route it fetched and checked
(`net/room-session.ts`). Migration 0013 holds it: `private_room`, `room_member` (athlete-scoped,
so erased with the athlete; the creator's row is how their rooms are found), three result columns,
`room_course.finishers`, which is what lets an erased rider's place be shown as "a rider" with
nothing of theirs, and `room_course.race_finished_at`. ⚠️ **Not signed by the instance**:
ADR 0028 D-6.1 signs results with the device key, which proves the same device produced the reports
and nothing about the order; an instance key would need its own publication, rotation and
revocation, which no ADR has decided — the result is authoritative only as the instance's answer to
its own riders over their own sessions.
**The device keeps its own copy** (#785, the owner's ruling of 2026-10-14: *"a ride in a room
always records, and the race result is stored with that ride on the device"*). `GameView` asks the
ride controller for a recording once the room has admitted the rider (`recordForRoom`: a paused
recording is left paused, #516, and the room's notice says so), and on *End ride* notes the race —
the room's place and finisher count, or that the rider crossed the line before the room's `finish`
(by the room's own last word on their distance, never the device's odometer: ADR 0028 D-2) with,
where the room's newest standings flag them across, their place among the riders flagged across and
how many those are (#1364, `placeAcross` and `across`: the room's flags and order, #1347), or that
they left it — on the RECORDER (`Recorder.noteRoomRace`). It goes out on the recording's
checkpoint header (`roomRaces`), so a ride recovered after the app closed before *Stop* keeps it, and
is saved as `RideFacts.races` — a list, one per race in the recording. Nothing of any other rider is
in it. Untrusted on read like every row: a race that does not read is dropped, and never refuses a
header, fails a checkpoint or hides a recording from recovery. It is in the account export
(`transfer/export-everything.ts`), goes with its ride, and is not synced.

**A race's live standings** ([#1347](https://github.com/openzigs/onyourleft/issues/1347),
[ADR 0051](adr/0051-live-race-standings.md), superseding ADR 0028 D-7.7). Protocol version 2 adds
two race-only messages: `name` — a rider's public name (`auth/public-athlete.ts`, carried in the
ticket's admission), sent once a seat and again on every rejoin — and `standings`, sent after every
frame of a running race, to each rider with the gaps to THEM. The room core keeps each racer's
distance after every tick and computes every time gap from it (`room/core/room.ts`
§`timeGapTicks`); the live W/kg is the power it simulated on the tick over the mass it holds, which
is never sent, though a racer can solve for it from a rider's speed and W/kg (ADR 0051 D-1). The client puts the room's numbers into words (`apps/web` §`game/room-ride.ts`
`raceStandings`) and computes none. A group ride sends neither. The finish order and the stored
result above are unchanged.

**Drafting in a room** ([#787](https://github.com/openzigs/onyourleft/issues/787),
[ADR 0038](adr/0038-drafting-in-the-first-multiplayer-release.md) D-4). Each tick, before anybody is
re-simulated, the room core takes every rider on the road at the distance it holds for them and runs
`@onyourleft/physics`' `fieldDraftFactors` — distance along the route alone, single file, no lateral
offset (D-3.4) — and rides each at `ridingConditions(mass, position, k)`; the frame's `draftPercent`
is `(1 − k) × 100`. Whether a room drafts is its maker's choice at `POST /v1/rooms` (`drafting`,
on unless false; migration 0024's `room_course.drafting`), fixed for the room, read into its plan,
and said to every rider in the welcome's `roomConfig.drafting` and on the room panel before the
start; off is every `k` set to 1 through the same code. The client predicts its own `k` from the
room's newest frame with the same function (`net/room-session.ts` §`draftFactor`), rides it in
`game/simulation.ts` §`draftWith` and is corrected by the room; the HUD shows the room's own figure
as a share of drag, never watts. No bot pacer or ghost is ever in a frame, so neither gives nor takes
a draft.

**No build step, and two third-party runtime dependencies.** Node 26 strips the types and runs
`src/main.ts` as committed, so the tsconfig adds `allowImportingTsExtensions` and
`erasableSyntaxOnly`; this repository's packages name no extension on their relative imports, and
`src/node-imports.ts` is the resolve hook that lets Node load them (#780). The instance imports
nothing but Node, this repository's own packages, `kysely` (since #769, in `src/store/` alone) and
`ws` (since #780, in `src/room/node/`) — both ADR 0037 D-9's rows — which
`apps/instance/third-party.txt` states and `check:notices` holds —
and that document is **the instance's own**, served at `GET /licences/third-party.txt` and kept out
of the app's notices (`docs/agents/licence-gates.md` §4g), because a rider's device carries none of it.

**The source offer is an endpoint** (ADR 0036 D-6). `GET /source` answers with this repository's tree
at the build's commit, or with the URL an operator who modified their instance configured. The
instance refuses to start knowing neither, and the Docker build refuses to build without the commit,
because the only other answer is `main`, which is not what is running.

#### Storage (#769, #770)

| Concern | Decision | Where |
|---|---|---|
| The port | `SqlStore`: athletes, device keys, sessions, signed activity records, rooms and results, and `eraseAthlete`. Every athlete-scoped read takes the athlete first and filters on it; a device key or session token held by one athlete is never re-pointed at another | `src/store/sql-store.ts` |
| The driver | SQLite through `node:sqlite` (ADR 0037 D-5's first option; `better-sqlite3` not taken). ⚠️ **Kysely 0.29.6 reads no rows from `node:sqlite` as it is** — it calls `all()` only when `stmt.reader` is set, which `StatementSync` lacks — so `node-sqlite.ts` adapts it (`reader` from the column count, parameters spread) and rewrites Kysely's bare `begin` to `BEGIN IMMEDIATE`, because a DEFERRED transaction that upgrades to a writer in WAL fails with `SQLITE_BUSY` whatever the busy timeout. WAL and a 5 s busy timeout on every connection. The one file that names `node:sqlite`, and `src/store/` the only directory that may name it or Kysely (`eslint.config.js`) | `src/store/node-sqlite.ts`, `open-sql-store.ts` |
| Migrations | Kysely's `Migrator`, over a list that REQUIRES `down` (Kysely's is optional and its `migrateDown` skips one without). `migrations.test.ts` reads the directory, and for each migration applies `1…n-1`, `n`, `down(n)` and `up(n)`, comparing `sqlite_schema` and fixture rows each time. `tools/migrate.ts` is the operator's hand tool | `src/store/migrations/`, `migrate.ts` |
| Proof | A round-trip harness whose read cannot be served by the writing connection, run red against three broken stores; athlete scoping enumerated from the port's keys over three athletes; erasure against every table with a foreign key to `athlete`, found in the schema, with every reference between two athlete-scoped tables carrying `athlete_id` on both sides (#842 review: a session could name another athlete's key and block that erasure); two writer THREADS with no `SQLITE_BUSY` escaping, and a busy-timeout-0 control that must see one | `src/store/testing/`, `src/store/*.test.ts` |
| Blobs | Content-addressed by SHA-256 (Web Crypto, so portable): `put`/`get`/`has`/`delete`, a key refused unless it is 64 lowercase hex characters, before any path or URL is made. Local disk by default (write to `incoming/`, fsync, rename — a `SIGKILL` mid-write leaves nothing under the final name), an in-memory fake, and S3-compatible over `fetch` with its own SigV4 (reproducing AWS's worked example). One conformance suite runs all three; the bucket half only when `OYL_INSTANCE_S3_*` is set | `src/blob/` |

⚠️ **The identity routes are the store's first consumer (#855), and `main.ts` still opens no
database.** The Docker image copies `src/` without installing `node_modules`, so the entry point
cannot import `kysely` until the image installs it — #780's work, with the box's database path.
Until then the handler is built without an identity and every identity route answers
`unavailable` (503).

#### Identity (#772, #773, #774)

An athlete on an instance is **a set of device keys** and nothing else — no password anywhere
(ruling Q12). Each key is a device's ADR 0014 key, which keeps signing that device's records
unchanged; the instance only ever verifies.

```mermaid
sequenceDiagram
    participant D as Device (apps/web)
    participant I as Instance
    D->>I: POST /v1/auth/challenge {publicKey}
    I-->>D: {nonce, expiresAt (+60 s)}
    D->>D: sign RFC 8785 {purpose:"oyl-auth-v1", instanceOrigin, nonce, publicKey, issuedAt}
    D->>I: POST /v1/auth/session {statement, signature}
    I-->>D: {sessionToken (shown once), expiresAt, athleteId, recoveryCodes (first time only)}
    D->>I: POST /v1/rooms/{roomId}/ticket (Bearer)
    I-->>D: {ticket (one room, one hello, 30 s)}
```

On an instance that holds keys, the sign-in and the ticket above travel only inside
`POST /v1/sealed` (ADR 0047 D-7 phase 2, #1210): the sign-in sessionless and signed by the key its
statement names, the ticket signed by the session's key. Only the challenge stays plaintext.

| Concern | Decision | Where |
|---|---|---|
| What is signed | `@onyourleft/domain`'s `deviceStatementBytes`: five members, RFC 8785, canonicalised once for the browser and the instance (ADR 0014 D-8). `purpose` is one of `oyl-auth-v1`, `oyl-link-v1` and `oyl-recover-v1`, so a sign-in cannot add a key and no activity record (which has no `purpose`) verifies as a statement; `instanceOrigin` binds it to one instance | `packages/domain/src/identity/device-statement.ts` |
| Refusals, in order | `wrong_purpose`, `wrong_instance`, `challenge_unknown` / `challenge_used` / `challenge_expired` (the nonce is spent before the signature is checked, so a replay of a whole request is `challenge_used`), `bad_signature`, `key_revoked`. Each is its own code | `apps/instance/src/auth/identity.ts` |
| Secrets at rest | The SHA-256 of every secret handed out — session tokens, recovery codes, link codes, email-recovery and address-confirmation tokens, invitation codes — never the secret. A test searches the database file, its WAL and its index for each one | `src/auth/`, migrations `0004-identity`, `0006-recovery-email-confirmation`, `0008-registration` |
| Registration | The first key an instance sees registers an athlete as the mode allows (#775): `approval`, `invite`, `open` or `closed` — **`approval` when unset** (owner's ruling on #775, 2026-10-15; `closed` before it) — read by `config.ts`. The project's image and the home deployment's compose file set `approval` too (rulings Q5 and Q13). The answer carries ten one-time recovery codes, once | `identity.ts` §`register`, `config.ts` |
| Rooms | A **ticket**, never the session token, in the hello: minted against a live session for one room, spent on admission, 30 s. Kept in memory by the process that runs the room; `TicketBook.admitterFor(roomId)` is the room core's `Admit` (#779). #781's Durable Object adapter plugs it in when it lands. Since [#3793](https://github.com/openzigs/onyourleft/issues/3793) a ticket is minted with a **rejoin token** beside it, which the app puts on the socket's upgrade (`?rejoin=…`): `TicketBook.holderOf` reads whose unspent ticket it stands for and spends nothing, so the Node router, past its socket ceiling, knows a rider coming back to a held seat before their hello (`src/room/node/router.ts`). It admits nobody and ends with its ticket | `src/auth/tickets.ts` |
| Other devices | A signed-in device mints a 5-minute, single-use **link code**; the new device signs `oyl-link-v1` with its OWN key. Revoking a key revokes its sessions and unspent link codes; the last key needs a recovery code the athlete holds (checked, not spent). ⚠️ Since #867 the **store** refuses the last key (`last_device`) and a rename past the limit (`rate_limited`) in the transaction that writes, so two requests at once cannot both pass a check made in an earlier call. A revoked key's records stay valid (ADR 0014 D-6) | `identity.ts`, `sql-store.ts` §`revokeDeviceKey`, §`renameAthlete` |
| Every device lost | A recovery code, or — only where the operator hands the identity a mail transport — an emailed single-use link (30 minutes). With email recovery off, no address is accepted or stored. ⚠️ Since #865 an address given — at registration or by `POST /v1/auth/recovery-email` — is **bound only once the athlete follows a single-use, 24-hour link mailed to it, from a device signed in as them** (`POST /v1/auth/recovery-email/confirm`); until then it recovers nothing, giving one answers the same whether or not it is held, and an address another account confirmed first is `address_in_use` to the mailbox's reader alone. ⚠️ Since #883 the confirmation mail is limited per athlete (`rate_limited`), per (athlete, address) so no athlete can spend another's share, and per address in all — except an athlete's first link of the hour, which always goes, so a stranger cannot starve an address's owner; an athlete has one unconfirmed link at a time | `identity.ts` §`recover`, §`requestEmailRecovery`, §`setRecoveryEmail`, §`confirmRecoveryEmail` |
| What other riders see | ONE projection, `publicAthlete`: the id and the display name. Every `athlete` column is classified public or private and a test reads the migrated table's columns; a declared mass travels only in a ticket and reaches no other rider | `src/auth/public-athlete.ts` |
| Display names | 1–32 scalar values after NFC; control, bidirectional and invisible characters refused, each by name. At most three changes a day; every earlier name is kept for moderation (#789) | `packages/domain/src/identity/display-name.ts`, `display_name_change` |
| Rate limits | In memory, fixed windows, per address (never logged) and per key. Since #775 the per-key limit counts only challenges spent by a valid signature, because a public key is not secret and anyone could otherwise lock its holder out. An unknown address shares no challenge bucket. An IPv6 client is counted by its /64. Behind a proxy, the address comes from a header the operator names, read only from loopback or a proxy the operator lists in `OYL_INSTANCE_TRUSTED_PROXIES` (#891's review: any private peer included Docker's bridge gateway). The registration and challenge limits reset on a restart; the report limit is counted from the database | `src/auth/rate-limit.ts`, `src/client-address.ts` |
| The client half | `apps/web/src/instance/sign-in.ts`: the local athlete first, then the device key, then challenge → sign → session, and the instance's athlete id kept on the device. It takes its transport as a parameter and names no `fetch`: #777 supplies the one module allowed to call an instance, after #778's disclosures | `apps/web/src/instance/` |
| Across platforms | `apps/web/browser/identity.browser.spec.ts`: the browser signs with the app's own non-extractable key in IndexedDB, and a real instance running in the spec's process verifies it, with a flipped signature byte and another instance's origin as controls | the browser gate |

#### Moderation (#83) and registration (#775)

Moderation is enforced at **one choke point**, which every route passes through. Blocking is not
checked separately in each feature. The operator's side is [`docs/moderation.md`](moderation.md).

| Concern | Decision | Where |
|---|---|---|
| The choke point | Every route declares whom it reaches (`Route.reaches`, required by the type): its caller's own data, another athlete named in its path, the moderators only, or an exemption with a reason. For a route that names another athlete, the handler asks `canSee(viewer, subject)` before the route runs. If the answer is no, it returns `not_found`, byte for byte what an athlete who does not exist gets. `canSee` is true only for an existing, active, unsuspended athlete where neither athlete blocks the other | `src/handler.ts` §`reachable`, `src/moderation/moderation.ts` §`canSee` |
| Walked from the table | `choke-point.test.ts` sorts `ROUTES` by that declaration. It calls every athlete-reaching route as a blocked rider, as the blocker and about a suspended rider, and every moderators' route as an ordinary rider. It fails on an "own" route that names an athlete in its path or its body | `src/moderation/choke-point.test.ts` |
| Swept by id | `by-id-sweep.test.ts` makes one of each entity as rider A and calls every route with a path parameter, taken from `ROUTES`, as rider B. A route that is not the moderators' or the owner's needs an entry: B must be answered as about an id nobody holds, with A's data read back unchanged, or the entry says why the route reaches another rider's entity by design. It catches a service that hands a scoped store method the wrong athlete id, which `sql-store.scoping.test.ts` cannot see (#4448). Since #4497 it sweeps an id in a body or a query the same way: every id-named property of a route's `request`, `form` or `query` schema needs an entry, and a route that reads its query without declaring `query` fails | `src/by-id-sweep.test.ts` |
| Not told | Block, unblock and report answer `204` whether or not the athlete named exists, so none of them reveals that a block is there. ⚠️ Nor does anything they leave behind (#891's review): a block is stored for any well-formed id, so `GET /v1/blocks` echoes the caller's own input, and a report about nobody is stored closed (`no_such_athlete`), so it spends the reporter's hourly allowance like any other. `canSee` is one query whatever the answer | `src/moderation/moderation.ts`, `choke-point.test.ts` (one caller per case) |
| The log | `moderation_log`, append-only in the schema: two triggers abort any `UPDATE` or `DELETE`. An action and its entry are one transaction (`SqlStore.moderate`). The log has no foreign key to `athlete`, so erasing an account does not erase what a moderator did to it. The erasure test lists every column that names an athlete without a foreign key, and says what erasure does to each | migration `0007-moderation`, `sql-store.erasure.test.ts` |
| Suspension | Revokes every session in the same transaction, and is checked again on every request. Sign-in is refused for every key the athlete holds (`account_suspended`, told only to them). Nothing is deleted | `sql-store.ts` §`applyToAthlete`, `identity.ts` |
| Moderators | The owner, and an optional deputy that the project's instance does not name (#905, reversing ruling Q13's deputy), each named by a **device key** in configuration, so a moderator can be named before their account exists. Nobody moderates a moderator: each attempt is refused and logged as `refused_<action>`. A report about a moderator is refused to them while another moderator is named; the **only** moderator dismisses it, logged as `dismiss_own_report`, the reason being their declaration of the conflict. A pending account signing in with a key the operator named later is activated and logged (`activate_moderator_key`) | `moderation.ts` §`roleOf`, `identity.ts` §`signIn` |
| Registration modes (#775) | `OYL_INSTANCE_REGISTRATION`, any case, and **`approval` when unset** (owner's ruling, 2026-10-15); the project's image sets `approval` too (rulings Q5 and Q13). A pending athlete gets a session that reaches only routes declaring `admitsPending` (their own account); the moderator approves or refuses, and each decision is logged. The named moderators' keys register active in every mode. New accounts: 3 an hour per client address | `identity.ts` §`register`, `moderation/routes.ts` |
| Public rooms (#775) | One pure predicate, `publicRoomEligibility`: approved, not suspended, 18+ confirmed (ruling Q5; a date of confirmation, never a date of birth), account age (counted from ACTIVATION, `athlete.activated_at`) and synced rides at operator-set thresholds (defaults 7 days, 3 rides). A ticket to a `public` room is refused `not_eligible` without it | `moderation/eligibility.ts`, `identity.ts` §`ticket` |

#### Sync (#37, #38, #776, #35)

Everything a device syncs is **the caller's own**: every route takes the athlete from the session
and never from the request, declares `reaches: 'own'` to the choke point below, and another
athlete's ride, file or item is `not_found`. An athlete awaiting approval (#775) reaches the export
and the deletion only. Two riders who
send identical bytes each hold their own record of them, keyed `(athlete, content)`.

```mermaid
sequenceDiagram
    participant D as Device (apps/web/src/instance/sync.ts)
    participant I as Instance (apps/instance/src/sync/)
    D->>I: GET /v1/sync/manifest?cursor= (receivedAt, id)
    I-->>D: [{kind, key, digest, receivedAt, deleted, activityId}], next
    D->>D: read its sync base — what the two agreed on last time
    D->>I: DELETE /v1/sync/items/{kind}/{key} — a synced ride deleted HERE, items first
    D->>I: GET /v1/sync/records/{content}, GET /v1/sync/files/{content} — never synced here
    D->>D: verify signature AND file hash (ADR 0014 D-6) BEFORE writing
    D->>I: POST /v1/sync/records {record, file} — what the instance is missing
    D->>I: POST /v1/sync/items/{kind}/{key} {body} — an item changed HERE
    D->>I: GET /v1/sync/items/{kind}/{key} — an item unchanged here that moved THERE
```

| Concern | Decision | Where |
|---|---|---|
| Ingestion (#37) | Refused in order, each with its own code: the file's type **from its bytes** (`file_type_unsupported`), that it decodes to at least one sample (`file_undecodable`), then ADR 0014 D-6's answers (`record_malformed`, `record_unsupported`, `record_signature_mismatch`, `record_content_mismatch`), then `record_not_your_key`, then — for a key since revoked — `record_key_revoked` unless the ride started before the revocation (#898), then — where the operator set them — `storage_limit_reached` and `ride_limit_reached` (#4318), counted in the writing transaction, a held file a duplicate and never refused. Nothing is written until every check passes. The file goes to the blob store, then the record and its manifest row in ONE transaction; a failed transaction takes the file back unless another athlete's record holds it, under a per-file lock. A duplicate is decided by the primary key and answers the first record | `src/sync/sync.ts` §`ingest`, `src/sync/activity-file.ts` |
| The manifest (#776) | `sync_item` (migration 0009): every activity and item, and a tombstone for each one deleted. Paged by `(receivedAt, seq)`, where `seq` is `AUTOINCREMENT` and `receivedAt` is written as `max(now, the newest)`, so no row is ever inserted behind a cursor a reader holds | `src/store/sql-store.ts` §`nextReceivedAt` |
| Items (#776's 2026-09-29 addition) | `write-up`, `ride-summary` (since #835), `side-camera-report` (the pose summary inside it), `goal`, `note`, `document`, `workout` (since #1100: the ADR 0017 workout file, keyed by the device's workout id, synced both ways since the owner's ruling of 2026-10-10, the device's change winning), `workout-goal` (since #1237: the rider's TYPED workout goals as JSON, one item keyed `goals`, which bound a heart-rate hold, ADR 0048 D-10; not `goal`, which is free text) — stored byte for byte as the device sent them; the device copy is canonical (ADR 0036). The client syncs write-ups, side-camera reports and ride summaries; goals, notes and documents wait for #836 on the device | `src/sync/sync.ts` §`putItem` |
| Reads (#38) | The caller's own activities only — no route reads another athlete's ride. Since #68 a ride's ADR 0004 visibility is recorded here (`POST /v1/sync/records/{content}/visibility`, migration 0038, `private` by default), and the one read across athletes is a leaderboard's, of efforts and never of rides (below). The list is ONE query a page; streams are served in full or at `?points=`, bucket means with a gap left `null`, and **never a position**; every response is `no-store` | `src/sync/sync.ts` §`owned`, §`streams` |
| Export (#35) | `GET /v1/account/export`: the account as JSON, each activity's signed record and the address of its ORIGINAL file (the true track, unobfuscated), every item, public keys only, each ride's visibility here, the segments the athlete published and every effort they shared (#68), the blocks and reports the athlete made (#83; whom, why and when, and never how a report was decided, which would say whether an id is real), every recovery address (up to two since #1194, each with when it was confirmed and the public key that gave it) and every confirmation's state (never the token's hash), the record of each of the account's sign-ins where the operator keeps them (#5122; the country only for the device that asks), and a list of what is left out and why — the moderation log and reports ABOUT them among it | `src/sync/sync.ts` §`exportAccount` |
| Deletion (#35) | `DELETE /v1/account` — only with a step-up beyond the session token (#898): one of the athlete's recovery codes, checked and not spent, or a fresh `oyl-erase-account-v1` statement signed by one of their own live keys (`src/auth/identity.ts` §`stepUp`); a suspended athlete reaches it, and the export, through a one-hour way-out session (`POST /v1/auth/leave-session`, `admitsSuspended`, migration 0012). Then: files first — each one no other athlete also holds — then every row, in tables **derived from the schema's foreign keys at the time of the call** (another athlete's block OF this one is kept, #899, as are a report ABOUT them and the moderation log: none of those columns has a foreign key, and `sql-store.erasure.test.ts` says why each is kept), then a sweep of files a concurrent upload added. A failure part way is retried safely. It reaches THIS instance only: not a copy already downloaded, and not another instance | `src/sync/sync.ts` §`eraseAccount`, `src/store/sql-store.ts` §`athleteTablesInErasureOrder` |
| Held until confirmed (#3910, ADR 0105 D-7) | Only where the sign-up requires usernames (`OYL_INSTANCE_USERNAMES=required`, the hosted instance): every route `held` `whileUnconfirmed` — each that stores rider content, widens who may see it, or spends the operator's money: the sync writes, publishing and sharing on segments and flagging them, making, joining and starting rooms, the AI routes that store a ride summary or call a model, the side camera — answers `account_unconfirmed` (403, told only to the athlete it is about) until the account has a confirmed recovery address and a consent to health data. A request that only narrows (`narrows`: a ride made private, a race consent or offer withdrawn, a ride's segment efforts withdrawn) is let through, so a rider held after a recovery reset can still pull back. Every other non-GET session route is `open` — reads, the export, every deletion and withdrawal, the account's own set-up, reports, blocks, moderation, the operator's settings — and `unconfirmed.test.ts` fails a new one that says neither. A moderator is exempt from the address half only; every other mode holds nobody (ADR 0036 D-3 (a)). The app's sync panel says to confirm the address mailed at sign-up; where the account has no consent (one made before the switch), it names the consent instead and offers it in the sign-up's words, given through `POST /v1/auth/health-data-consent`, sealed and `open` (#3974): #3982's route, where a later wording the instance lists supersedes the one held, and the same or an older one, or any where the held wording is one the instance does not list, is kept | `src/handler.ts`, `src/route-kit.ts` §`whileUnconfirmed`, `src/auth/identity.ts` §`writesHeld`, `src/sync/unconfirmed.test.ts`, `src/auth/health-data-consent-later.test.ts`; `apps/web/src/views/SyncPanel.tsx` |
| The client (#776) | `apps/web/src/instance/sync.ts`: **the device's change wins** (ADR 0036 D-3). Each copy is read against the device's **sync base** — what it and the instance agreed on at the last sync (`packages/store` §`SyncBaseRecord`, schema v14), a row that outlives its ride so the device remembers deleting it. A synced ride missing here is deleted on the instance, its items first, and never pulled back; a ride never synced here is pulled, verified before any write, through the rider's own import path; a ride the instance lacks is pushed, as a FIT signed with the device key; an item changed here is pushed, and only an item unchanged here whose instance copy moved is pulled. ⚠️ #893's first draft pulled whatever differed, before pushing — which pulled back a ride deleted here and overwrote a write-up replaced here, and its review found both. A pulled record is NOT kept on the device — `putActivityRecord` refuses another device's key, and that rule stands — so a pulled ride is never signed again. It names no `fetch`: `sync-port.ts` hands it the sealed transport (#1195) | `apps/web/src/instance/sync.ts`, `sync-port.ts` |

⚠️ **Wired to a running box since #1195, sealed only** — a reviewer who remembers "not wired to a
running box yet" is reading the old file. `src/instance.ts` hands the handler a sync over the blob
directory it already configures (`OYL_INSTANCE_BLOBS`, #791; files under its `objects/`, which
`operator backup` copies) — and only when the instance holds keys, because every sync route is
sealed-only (ADR 0047 D-7, D-14 Q7) and a keyless instance seals nothing: there every sync route
still answers `unavailable`. The client calls it from the Instance screen's *Sync now*
(`apps/web/src/instance/sync-port.ts`, `views/SyncPanel.tsx`), over the sealed session, offered only
with the instance's card and drawn not at all with no instance; another device's key is admitted
only from the rider's confirmation on that screen.

#### Segments and leaderboards (#68)

The first feature here that needs a server, and why: **a leaderboard is a total order over a set
somebody must first enumerate** (#57). So a board is **instance-scoped** — the riders on THIS
instance whom the caller may see — and says so in words on the screen. There is no global board
(#56's aggregator), and no follows or club board until there is a follow (#79) or a club (#82).

```mermaid
sequenceDiagram
    participant B as Bea's device
    participant I as Instance (apps/instance/src/segments/)
    participant A as Anna's device
    B->>I: POST /v1/segments {segment} — a public segment, no point of it in a privacy zone
    I->>I: id = first 32 hex of SHA-256(canonical definition); distance measured here
    A->>I: GET /v1/segments — names and distances, never a path or a publisher
    A->>I: GET /v1/segments/{id} — the definition; the device checks it hashes to {id}, keeps a copy
    A->>A: "Match my rides" finds Anna's efforts on it, deciding private-match from HER zones
    A->>I: POST /v1/sync/records/{content}/visibility {public}
    A->>I: POST /v1/segments/{id}/efforts/{content} {efforts: [{startedAt, elapsedSeconds, visibility}]}
    B->>I: GET /v1/segments/{id}/leaderboard?scope=instance&period=last-90-days
    I-->>B: [{rank, rider, yours, elapsedSeconds}] — one read, never a position, date or athlete id
```

| Concern | Decision | Where |
|---|---|---|
| Who is on a board | Four conditions, each its own test: the rider is one the caller may see (`canSee`'s rule as ONE SQL condition, `sql-store.ts` §`seenBy`, held to `canSee` pair by pair), the ride is `public` here, the effort is `public` and not `private-match`, and on a rolling window it started at or after the segment was published HERE | `src/store/sql-store.ts` §`listSegmentBoard`, `src/segments/leaderboard.test.ts` |
| One row each | An athlete's best, fastest first by elapsed time, ties to the earlier start then the id (`@onyourleft/domain` §`rankOrder`'s rule), at most 50 | `src/segments/segments.ts` §`board` |
| Bounded reads | Two statements a shared board whatever its length — the segment, then the board with its names in the same join — counted with the store's `onQuery`; every scope and period answered through `segment_effort_board` or `segment_effort_own`, never a scan of an effort table or of the rides, read off `EXPLAIN QUERY PLAN` | `src/segments/leaderboard.test.ts` |
| What a row says | A rank, a display name through the one public projection (a hidden name is "Rider"), whether it is yours, and the time. No coordinate, date, ride or athlete id, read off the raw body | `src/segments/segments.ts` |
| Whose efforts | The device matched the ride and decided each effort's visibility from the rider's zones, which the instance never holds. The instance checks what it can: the ride is the caller's synced ride, holds a position, and the effort lies within its recorded time. Whether it is PLAUSIBLE is the integrity row's, below | `src/segments/segments.ts` §`shareEfforts` |
| A segment's identity | A digest of its definition (`@onyourleft/domain` §`publishedSegmentId`): the same definition published twice is one segment, a device knows which of its own segments is published without being told, and an added segment is filed under that id | `packages/domain/src/segment/published.ts` |
| Erasure (#35, decided here) | An erased account's efforts go, and so does every segment it published, with every effort anybody shared on those — explicitly, because `segment_effort.segment_id` has no foreign key (one athlete's row may not point at another's, #842). The other riders' copies stay on their devices (ADR 0036 D-3). A ride deleted here takes its efforts by `ON DELETE CASCADE`; a publisher's *Withdraw* takes the segment and its efforts | `src/store/sql-store.ts` §`eraseAthlete`, §`withdrawSegment` |
| Withdrawing one's own efforts (#4473) | Sharing none from a ride takes the caller's own efforts from that ride off the segment whether or not the segment is still one they may see, and answers `{ efforts: 0 }` whatever has become of it: nothing about the segment. Only the ride must be theirs, and only their own rows go, even from a file another rider also synced. Sharing efforts still needs a segment they may see. `GET /v1/segment-efforts` (`?segmentId=` for one segment) lists the caller's own shared efforts and nobody else's: segment id, ride file hash, start, time and visibility | `src/segments/segments.ts` §`shareEfforts`, §`sharedEfforts`, `src/segments/own-efforts.test.ts` |
| Sealed | Every route sealed-only from the first (ADR 0047's amendments of 2026-11-05 and 2026-12-16) | `src/sealed/phase-two.ts` |
| Integrity (#69) | An implied speed impossible for the sport (`@onyourleft/domain` §`implausibleEffort`: a ride over 27.8 m/s, a run over 10.5 m/s, against the length measured here) is excluded when shared, kept with its reason for its own rider, and logged. A rider with an effort of their own on the segment may flag another rider's effort (off every shared board at once; the ride unchanged) or the segment as hazardous (nothing on it ranked), from a closed list of reasons, 10 a day. Every exclusion and flag goes in `segment_integrity_log` (migration 0039), append-only by trigger, read by moderators at `GET /v1/moderation/segment-log`. The rule, its thresholds and its measured detection (8 of 13 impossible, 0 of 12 genuine) are in [`leaderboard-integrity.md`](leaderboard-integrity.md), held to the code by a test | `src/segments/segments.ts`, `src/store/sql-store.ts` §`flagSegment`, `src/segments/integrity.test.ts` |
| The client | `apps/web/src/instance/leaderboard-port.ts`: publishing offered only for a segment that is `public` on the device with no point of its path in a privacy zone NOW (ADR 0004 C), (every point, and every line between two neighbouring points), and the instance asked whether a segment is there only for one that may be published or came from it — one this device published or shared on is remembered by its identifier (`oyl.instance-leaderboards.v1`, forgotten on a disconnect or an erase), so it can still be withdrawn once it is withheld; sharing makes the ride `public` here and there alike (one vocabulary, ADR 0004), and puts it back as it was in both when the instance does not take the efforts — on the instance to the visibility the instance answers it had; every effort on a segment whose path enters a zone is sent `private-match`; withdrawing takes that segment's efforts off and changes nothing else, from the rides this device knows and every ride the instance lists for that segment (`GET /v1/segment-efforts?segmentId=`, at most 100 a press; an instance without the list answers `404` and the device's own record is used alone); a board's answer held to its shape. With no instance nothing renders and nothing is sent | `apps/web/src/segments/InstanceBoard.tsx`, `InstanceSegments.tsx` |

#### The history index (#835, ADR 0040)

A searchable index of each rider's synced history, which the post-ride write-up may look back at.
**An index, never a store of record** (D-1): every row is cut from a live synced item, and deleting
them all loses nothing, because a catch-up makes them again.

```mermaid
sequenceDiagram
    participant D as Device (apps/web)
    participant I as Instance (apps/instance/src/history/)
    participant O as Local embedding model (Ollama, no published port)
    D->>I: POST /v1/sync/items/ride-summary/{ride} — passages the DEVICE built from #809's input
    I->>I: cut every write-up, ride summary, goal, note and document into passages of ≤ 900 characters
    I->>O: POST /api/embed {model, input: "search_document: …", truncate: false} — to an address checked local
    I->>I: one transaction: still live with that body? then keep passages, vectors, model, dimension, prefixes
    D->>I: POST /v1/history/search {query, rideId, limit ≤ 6, characters ≤ 5 400}
    I->>O: embed the query ("search_query: …")
    I-->>D: the CALLER's best passages of THIS model, each with a label ("Write-up of a ride 3 weeks earlier")
    D->>D: accept the shape, screen a write-up again, fence the rest as data: template v2's history step
    Note over I: since #1099, the instance's own analysis agent asks the same search in-process
    I->>I: history_search {query} — the JOB's athlete, ≤ 6 passages, ≤ 5 400 characters, write-ups screened again, fenced
```

**Retrieval is a tool on the instance, not a device step** (#1099, ADR 0046 amending ADR 0040 D-8).
The analysis agent's `history_search` tool calls the index's own search in-process
(`History.searchFor`) with the job's athlete; its schema is a query and nothing else. It keeps
ADR 0040's bounds (6 passages, 5 400 characters, a 2 000-character query) and three calls a run,
screens a retrieved write-up again and leaves out one that fails (saying how many), drops any kind
the index does not cut from, and answers *history is not available* rather than failing the run when
the index is off or cannot be reached. On an `instance-hosted` job what it returns reaches the hosted
model only masked (#1101, `src/analysis/hosted.ts`). The device-side step below remains until #1103
removes the on-device runner.

| Concern | Decision | Where |
|---|---|---|
| Rows | `history_source` (one per item indexed: its digest, model, prefix convention, outcome) and `history_passage` (text, model, dimension, convention, a unit `Float32` vector as a BLOB), migration 0010. Both name `athlete_id`, so the schema-derived erasure takes them; a put or a delete of the item drops its rows in the SAME transaction (`replaceSyncRow`) | `src/store/migrations/0010-history-index.ts`, `src/store/sql-store.ts` |
| Ranking | Brute force: a dot product of unit vectors in TypeScript over the caller's rows of the configured model, dimension and convention only (D-4, D-7). `sqlite-vec` is the named fallback, owed only if a query on the owner's box passes 250 ms | `src/history/history.ts` §`search` |
| The model | Ollama's `/api/embed` by plain `fetch`, `truncate: false`, the model's own prefixes; defaults to `nomic-embed-text` (Apache-2.0, the owner's ruling, D-5). A change of model or prefixes makes every item pending again; until it has caught up, retrieval returns fewer passages rather than a mixture | `src/history/embedder.ts` |
| The address (D-6) | Configured: localhost, a loopback or private literal, or a single-label name — anything else turns the index OFF (never the instance), and says why. Connected: the name is resolved on every request, every address must be local, and the request goes to the checked address with `redirect: 'error'` | `src/history/address.ts`, `src/config.ts` §`readHistorySettings` |
| What is never indexed | A side-camera report (the pose summary, D-2 item 1) and any item carrying a `data:` URL — looked for in every string of the PARSED body, keys included, by a scan linear in its length, with or without a media type (#918); the rider's own text is otherwise kept whole | `src/history/passages.ts` §`holdsDataUrl` |
| One item the model will not take (#918) | Marked `failed` and gone past, so it cannot stop the sweep for every rider; tried again an hour later. A model that cannot be reached still stops the sweep, and a running instance tries again every five minutes | `src/history/history.ts` §`catchUp`, `src/instance.ts` |
| How often it may be asked (#918) | 30 searches a minute per athlete, then `rate_limited`, counted before anything is embedded and swept at the end of its window like every other limit | `src/auth/identity.ts` §`historySearchesPerAthlete` |
| The agent's tool (#1099) | `history_search`; the athlete is the job's, never an argument; on a hosted job its results are masked like every message (#1101) | `src/analysis/tools/history-search.ts`, `src/analysis/hosted.ts` |
| Scoping (D-3) | The athlete is the session's; `sql-store.scoping.test.ts` probes the index's reads with three athletes, and `history.test.ts` searches as each | |
| Export and erasure (D-10) | The export says which model built the index and how many passages, never the passages or vectors; `DELETE /v1/account` takes them with everything else | `src/sync/sync.ts` §`exportAccount` |
| The device's half | None since #1103: retrieval is the agent's `history_search` tool on the instance (#1099), and a passage reaches the agent inside a fence no passage can close. The device has no retrieval path and no hosted step port (#1103), and an unreachable instance is a sentence, never a failed run. Template version 2's history step and the device's `history.ts`, which had no caller after #1103, went in #1797 | `packages/analysis/src/template/agent-v1.ts` §`fenceData` |

⚠️ **Mounted on a running box, and fed by sync since #1195.** `src/instance.ts` builds the index and
serves `/v1/history/search` when `OYL_INSTANCE_EMBEDDING_URL` is set, and on an instance holding
keys a synced item now reaches it (above). The shipped client still asks for no history; whoever
wires that owes ADR 0040 D-11's disclosures first.

#### The API contract (#36)

| Concern | Decision | Where |
|---|---|---|
| The specification | OpenAPI 3.1, **generated** from the route table the handler dispatches on, committed as `apps/instance/openapi.json` and served at `GET /openapi.json`. `src/openapi.test.ts` fails when the committed file is not what the table generates, and calls every route through the real listener to check its body against the declared schema | `src/routes.ts`, `src/openapi.ts` |
| Errors | One shape, `{ "error": { "code", "message", "fields"? } }`. `code` is stable and machine-readable; `message` is a fixed sentence per code and **never carries a value from the request** — ADR 0004 D widened to every field, because the instance cannot tell where a stranger's client put a coordinate. Another athlete's resource is `not_found`, never a 403 | `src/errors.ts` |
| Codes | `validation_failed` 400 (with `fields`, each naming a field and a problem), `unauthenticated` 401, `not_found` 404, `method_not_allowed` 405 (with `Allow`), `payload_too_large` 413, `rate_limited` 429, `internal` 500 — and since #855 identity's: the seven sign-in refusals and `code_unknown` / `code_used` / `code_expired` (401), `registration_closed` 403, `key_in_use` and `last_device` 409, `unavailable` 503 — and since #83 and #775 `account_suspended`, `registration_pending`, `registration_refused` and `not_eligible` (403, each sent only to the athlete it is about; since #3910 `account_unconfirmed` too) and `moderation_not_applicable` 409. A block is never a code: it is `not_found`. Several codes share a status, and the specification names every code a status can carry. Adding a code is an addition; renaming one is breaking | `src/errors.ts` §`ERROR_STATUS` |
| An unhandled exception | `internal`, with no message, stack or path; the log gets the error's **name** alone | `src/handler.ts`, `src/log.ts` |
| Request bodies | Bounded before routing: a declared length over the limit is refused unread, and an undeclared one is read only up to the limit | `src/handler.ts` §`boundedBody` |
| Pagination | **Keyset, never offset**: a list is ordered by (sort key, id) and a page is the next `limit` rows after an opaque cursor. Every row present when a listing begins is returned exactly once however many are inserted between pages; an offset control in the test shows the failure it prevents. `limit` defaults to 50 and is at most 200 | `src/pagination.ts` |

**Versioning.** The identity routes live under `/v1/` (#772's diagram named `/auth/…`; these are
those paths, versioned). The five metadata routes — `/health`, `/source`, `/openapi.json`,
`/licences/third-party.txt` and `/instance` (#777) — are unversioned and only ever gain fields. The API a client syncs
through lives under `/v1/` from its first route (#776). **A breaking change is `/v2/` served beside
`/v1/`, never an edit to `/v1/`**, because anyone can run an instance and a third party implements
against this contract (#36's revision block): a change that would break a stranger's client is
breaking whether or not this repository's own client notices. `info.version` in the specification is
the API's version, not the package's.

⚠️ **What the contract does not have yet, and who owes it.** Since #855 the identity routes
produce `unauthenticated`, `rate_limited` and `validation_failed` and take JSON bodies; since #881
the pagination parser has its first callers, the sync manifest and the activity list.

### The analysis agent on the instance

[ADR 0046](adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) D-7 and D-8;
[#1096](https://github.com/openzigs/onyourleft/issues/1096) (the model connection) and
[#1098](https://github.com/openzigs/onyourleft/issues/1098) (the agent). It lives in
`apps/instance/src/analysis/`. Its caller is the job engine,
[#1095](https://github.com/openzigs/onyourleft/issues/1095) (`analysis/jobs.ts`, below).

#### Analysis jobs — #1095

ADR 0046 D-11. A device asks for a write-up with `POST /v1/analysis/jobs` (`{ input,
templateVersion, source, rideId? }`); the instance checks the body (`analysis/job-input.ts`: no picture, then
the input's exact `RideAnalysisInput` shape and its 4 KiB budget), queues a row in `analysis_job`
(migration 0020) and answers `202 { jobId }` at once. One worker claims the oldest queued job of any
athlete and runs it on the engine port — the agent over `modelForSource` in production
(`analysis/engine.ts`), a script in tests — appending each event to `analysis_event` while the job is
`running`, then ending it with one `result` event. One job per athlete is queued or running at a
time (`job_running`), and twelve starts an hour per athlete are allowed (`jobs.ts`
§`DEFAULT_ANALYSIS_STARTS`).

**Naming the ride — #1229.** A start may carry `rideId`, the ride's own id, which the device sends
only when its sync base says the ride was synced (`ride-analysis/instance-analysis.ts`
§`syncedRideId`). The instance refuses one that is not among the caller's live signed records
(`validation_failed` on `rideId`), keeps it on the job (`analysis_job.ride_id`, migration 0022) and
hands it to the agent, whose `history_search` then leaves that ride out and dates the others against
it in whole weeks (ADR 0040 D-2). ⚠️ **A ride not yet synced is written up without relative ages —
never synced first, never refused**: a sync sends far more than a write-up does and is the rider's
own press of *Sync now*. A ride the base names and the instance no longer holds is refused and the
start made again without it. Before #1229 the running instance also handed the engine no history
index at all, so `history_search` answered "unavailable" on every job.

`GET /v1/analysis/jobs/{jobId}/events` is Server-Sent Events: every event after `Last-Event-ID`, then
live, ending after `result`; a `: hb` comment at most every 25 s (`OYL_INSTANCE_ANALYSIS_HEARTBEAT_MS`)
keeps the tunnel open. Events are `progress` (a step, or a tool by name), `section` (screened text),
`withdrawn` and `result`; none carries a tool's arguments or results. ⚠️ **The stream does not name
an event `end`**: that kind is the sealed stream's own (`sealed/routes.ts`), which ends every
re-sealed stream with it, so a plaintext stream simply closes after `result`. Every job route is
sealed-only (ADR 0047 D-7), and `sealed/routes.ts` forwards the heartbeat comments as they are.

Cancel aborts the engine's signal and ends the job `cancelled` at once, so nothing the engine says
afterwards is appended. Ack deletes the write-up and the events. An ended job goes seven days after it
ended (the hourly sweep), and a job a stopped instance left unended is failed `interrupted` at the
next start, never run again. ⚠️ **ADR 0046 D-12's kept result is not this table**: the candidate is
deleted on ack, as #1095 specifies, and the copy another device reads is the write-up the device
syncs as an item (#776).

#### Re-plan jobs — #1243

[ADR 0048](adr/0048-workouts-that-change-during-the-ride.md) D-10 and D-11: the second job type. A
device asks with `POST /v1/analysis/replans` (`{ input, templateVersion, source }`, sealed-only like
every job route), and the job is then read, followed, cancelled and acknowledged through the job
routes above. **It proposes and does nothing else**: the instance writes no number to anything and
has no path to a trainer (`analysis/agent-safety.test.ts`), and nothing on the instance starts one.

| Part | What it owns |
|---|---|
| `analysis/replan-input.ts` | The input's exact shape, at most 8 KiB: `revision`, `summarySeq`, `currentBlock`, the rider's typed `goals`, the plan's `blocks` as shares with no label, and one summary for each block ridden (seconds, heart rate in beats per minute, seconds in range, mean power as a share, cadence, rescues, an effort check-in). No stream, position, date, name or watt has a key, and no string is free text |
| `analysis/replan-template.ts` | What the model is told. The moves and reasons are spelled from `@onyourleft/domain`'s lists. The moves are in the system message; the reasons are offered per request, in the first message (`offeredReasons`, #1329): never `on-plan`, `goal-time-in-range` only when the goals hold a time in range, `effort-check-in` only when a summary holds an effort. A reason on the list but not offered is still read, and the device says the move alone. Its `version`, `re-plan-1`, is **how a re-plan row is told apart** in `analysis_job.template_version` (a write-up's is `1`); there is no job-type column |
| `analysis/tools/replan-tools.ts` | `ride_so_far` (the last 12 summaries, from the input), `goals` (#836's free text, cut to 1 000 characters) and `saved_workouts` (the rider's own, by sync key and block index, no name). **No `recent_rides` and no `history_search`**: spike 0022's option H, taken |
| `analysis/replan-agent.ts` | The loop and its budgets: 4 model turns, 3 tool calls, **45 s counted from when the job was queued**, 16 000 tokens and 128 an answer (measured, #2841). Every answer is held to a schema of the closed lists on the local model, which calls a tool by answering `{"look":"<name>"}`. The answer must be exactly `{ "move", "reason" }` or `{ "keep": true }`; the instance copies `revision` and `summarySeq` from the input and reads the whole with `decodeProposal`. Anything else is no proposal, with no rewrite |

A job's `result` is `{ status: "succeeded", proposal }`, where `proposal` is one `Proposal` or
`null` when the model kept the workout as it is, or `{ status: "failed", failure }`, where `failure`
is a job failure or `not-a-proposal`. It carries no text, and a re-plan's stream holds `progress` and
`result` only. Re-plans have their own start limit, twenty-four an hour per athlete
(`jobs.ts` §`DEFAULT_REPLAN_STARTS`), and share `job_running` with a write-up. A hosted re-plan runs
only on the rider's own key, under their recorded consent, masked (`source.ts`, the owner's Q5).

⚠️ **What this does not give.** One worker serves every athlete, so a re-plan queued behind a
write-up can spend its 45 s waiting and end `out-of-time` with no model asked. The input is kept in
the job row for the seven days a job with no write-up is kept. The budgets are the issue's proposed
figures: no multi-turn re-plan was measured (spike 0023 measured a write-up's one model call). The
route's one caller in the app is `apps/web/src/workout/replan-job.ts` §`startReplan`, since #1244.

```mermaid
flowchart TD
    A[job claimed: device-built input + the job's athlete] --> B[system prompt from the package template<br/>+ the ride's sections as the first user message]
    B --> C{model step}
    C -- tool call --> D[validate args against the tool's schema]
    D -- invalid --> E[tool error result, counted against the budgets]
    D -- valid --> F[run the read-only tool for job.athleteId<br/>result fenced as data, bounded in characters]
    E --> C
    F --> C
    C -- text --> G[screen with @onyourleft/analysis]
    G -- fails --> H{one rewrite left?}
    H -- yes --> C
    H -- no --> I[withheld: nothing kept]
    G -- passes --> J[stream screened sections; return the write-up]
    C -- budget spent / abort --> K[failed or cancelled: nothing kept]
```

| Module | What it is |
|---|---|
| `model-turn.ts` | the port: one model turn, its request and its **closed** failures. The agent is written against it, never against the SDK |
| `model.ts` | the **one** module in the repository that imports `ai` and `@ai-sdk/*` (`eslint.config.js` §`AI_SDK_IMPORT_PATTERNS`). It sets the SDK's global default provider to one that throws, so a string model id never reaches the Vercel AI Gateway; checks the configured name's address on every turn (`history/address.ts`, reused) and connects to the checked address; refuses any URL but the configured base; and maps every error to a closed failure, never the server's words |
| `agent.ts` | the loop: tools chosen by the model, the budgets (24 turns, 16 tool calls, 10 minutes, 40 000 tokens counted as sent and answered), a turn's allowance (1 024 tokens, and 3 072 more once the run's model has shown that it reasons, or the figure a rider or operator set for it, #1268), the screen with one rewrite, streaming a section only once it has passed, `withdrawn` on a later failure, and cancel within one step |
| `tools/` | `ride_sections`, `recent_rides` (at most 8), `goals` (at most 4 000 characters) and, since #1099, `history_search` (the ADR 0040 index in-process, 6 passages, 5 400 characters, three calls a run), and since #1100 `workouts` (at most 10 and 4 000 characters: name, total time and the Workouts screen's shape sentence, every row re-validated by `decodeWorkoutFile` and skipped when it fails), each validated against its own schema and reading through `reads.ts`' one method — read-only by type, and unable to spell the side-camera report's kind |
| `hosted.ts` (#1101) | **every message of every request to a hosted model is masked here** (`@onyourleft/analysis` §`maskForHosted`): the system prompt, the ride input's first message, every tool result, every rewrite, and the model's own text and tool arguments sent back to it. The hosted connection is built here and nowhere else, and only with the athlete's guard (`hosted-seam.test.ts` walks every shipped module). The guard is the athlete's synced `masking` item (key `guard`: their words-to-mask list and privacy zones, ADR 0046 D-10), pushed and pulled through the sealed sync routes, scoped, erased and exported with the athlete; a missing or malformed one is `hosted_unavailable` and nothing is sent. A local job is never masked (ADR 0040 D-9) |
| `fake-model-server-testing.ts` | an OpenAI-compatible server on loopback for tests: plain replies, tool calls, a malformed call, the "does not support tools" 400, a 5xx, a slow reply, a reply cut off by `length` and a reply that carries reasoning |

What holds it, test by test: `agent-safety.test.ts` walks every module's imports (no store write,
sync path, socket, `fetch`, trainer or picture, each with a red control); `agent.test.ts` runs the
loop over a three-athlete store and through the fake server. The prompt is
`@onyourleft/analysis` §`ANALYSIS_AGENT_TEMPLATE_V1`, frozen by a digest. ⚠️ **What is not
claimed** (ADR 0040 D-8): that a model ignores an instruction planted in a goal. The fence makes the
boundary unambiguous; what holds whatever the model does is that the budgets end the run, no tool
takes an athlete, and nothing unscreened is streamed or kept.

#### The hosted allowance — #3513

`src/analysis/allowance.ts` (ADR 0105 D-6.4): on an instance whose operator set
`OYL_INSTANCE_AI_SPEND_CEILING`, a write-up or re-plan on the operator's key is admitted by
`jobs.ts` before it is queued, after `recover` has settled what a stopped instance left open. The
store reserves the job's worst case (its token wall at the higher price) against the UTC month and
counts it in the rider's counter in one transaction (`sql-store.ts` §`reserveHostedAi`, migration
0060), keyed by the job's id; the job settles when it ends — to its reported tokens, to nothing (and
the counter back) when nothing was sent, or to an estimate when a call was sent and gave no figure
(#5167): its whole worst case, or the most its calls can have been billed where that is more
(`model-turn.ts` §`createRunBill`, a token for every byte). The month counts estimates apart too
(`hosted_ai_month.estimated`, migration 0077). A call the service did no work for (`model.ts`
§`didNoWork`: 401, 402, 403, 429, or never connected) costs nothing and keeps the rider's count. On a
service that gives no figures a job stops once that bill reaches its reservation (`model-turn.ts`
§`reachedReservation`). The
month's figures reach `/metrics` with no rider in them, and the alert rules divide the committed
spend by the ceiling. What it does not do yet is in #3513: storage, ride and room limits and the
fit-check quota. Since #4004 it also admits each call of the AI pacer or AI bots on the project's
key (kind `ride-ai`, one call's worst case, `RIDE_AI_TOKEN_WALL`), counted in the rider's monthly
minutes (`OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH`, migration 0062: a minute with any call counts
once), and refuses one that would run unmetered. Since #3512 the operator's key may serve other riders
on the declared hosted instance (`OYL_INSTANCE_SHARED_MODEL`, read only beside
`OYL_INSTANCE_HOSTED=true` and a ceiling): `hosted-key.ts` §`jobHostedKeyState` for the job sources
alone, and `source.ts` accepting that one other key under the rider's own consent and guard.
Since #4002 a call on that shared key carries the operator's extra `provider` and `reasoning` fields
(`allowance-settings.ts` §`readSharedModelRequest`, sent by `model.ts`), and a 402 is a failure of its
own, `no-credit`: settled at zero, logged and counted, and that kind of call is paused for five minutes,
at admission and again before the key is opened, and then tried with one call (`shared-credit.ts`).

#### Bot-tactics decisions and the model slot — #2709

Since #4004, on the declared hosted instance in Share mode with ride minutes set, a rider the local
model is not offered to, whose consent to the shared key's service is recorded, is offered the
AI pacer and AI bots on the project's key instead (`tactics.ts` §`TacticsHosted`): the status says
`hosted` and names the service's origin, each call is admitted by the allowance before any key is
read, and runs on the write-up's own `modelForSource` (key decision, consent, masking), one turn
with no tools; it takes no slot and no warm-up. Every other instance is unchanged.

[ADR 0071](adr/0071-model-chosen-lap-race-bot-tactics-during-a-ride.md) D-3 to D-7. A device racing "AI bots"
asks its instance for one decision at a time: `POST /v1/analysis/tactics/decide` with `{ input }`,
`@onyourleft/domain` §`ModelTacticsInput` (seats, styles, ranks, gaps, W′ shares, drafting, moves,
laps and metres to the line, launch distance, grade ahead, the course ahead (#2794), the rider's
gap, rank and W/kg — no coordinate, no name, at most 4 096 characters). `analysis/tactics.ts` refuses, before any model is
called: a rider the settings do not offer the **local** model to (`local_unavailable`; the switch
for other riders applies), one with no consent naming the local model address the settings give now
(`tactics_consent_required`; migration 0046's `athlete_tactics_consent`, so a changed address
withdraws every consent at once), a race state of any other shape (`validation_failed`), and a
second rider while another's race holds the slot (`tactics_busy`). Then ONE call to Ollama's own
`/api/chat` (`tactics-prompt.ts`): no `tools` field, `think: false`, `format` the answer's schema,
at most 400 tokens, 10 s at most, the address checked on every call (`local-server.ts`
§`askLocal`). The answer is read field by field by `@onyourleft/domain` §`readModelTacticsAnswer`
(8 192 characters at most; any key the schema does not name, a move outside the seven, a seat
outside the field or named twice is `tactics_invalid`) and only the moves are returned — never a
power, never the model's text. No hosted model plays the bots, on any key.

**Since #2836 a decision is for ONE bot** ([ADR 0081](adr/0081-ai-bots-asked-one-at-a-time-from-a-menu-and-sit-in-is-no-opinion.md), Accepted). `input` is that bot's ask:
the race in short (laps, the course ahead, the rider, and every racing bot's seat, style, place,
move and gap), the story so far in numbers and closed words, and last the bot, with its cue words
and the menu of two to four moves the device offers it. `tactics-prompt.ts` §`tacticsUserContent`
writes what the model reads from the ask **after** it was read field by field, key by key in its
own order, the story as one line (`@onyourleft/domain` §`modelTacticsStoryLine`); the prompt is
`tactics-8`, the answer's schema is built from the menu with the reason word first, and the answer
is capped at 48 tokens. The route answers `{ reason, move, effort? }`; a move off the menu, or no
reason word, is `tactics_invalid`, and the race state a device sent before #2836 is
`validation_failed`. One athlete may ask 90 times a minute (it was 30), still one call at a time.
Each call writes one `tactics-call` log line (`log.ts` §`EVENT_KEYS`): the prompt's version, the
model's name, how it ended, and the model server's load time, tokens in and out and times.
Numbers and closed words only, never the model's text, a move or anything of the race.

`POST /v1/analysis/tactics/start` takes the slot and sends one warm-up call about a fixed race
(`WARM_UP_INPUT`, nothing of the rider's) so the first decision is not about 11 s late;
`…/end` lets it go. The slot (`analysis/tactics-hold.ts`) is in memory: one model race per instance,
and **while it is held the job worker claims re-plans only** (`claimAnalysisJob({ templateVersion
})`), so a write-up asked during a race stays `queued` and runs when the race ends; one already
running is not stopped, and its agent's 10-minute budget counts from its own run. The hold also
ends after 30 s with no tactics request, and at a 2-hour ceiling however often it is refreshed —
after which that rider is `tactics_busy` until they have been quiet 30 s, so a client in a loop
cannot start a fresh ceiling. `tactics-jobs.test.ts` holds a write-up through a race and reads it
back `succeeded`; `tactics.test.ts` reads every refusal back through the routes and asserts the
model server was sent nothing.

#### AI bots on the device — #2710

ADR 0071 D-1, D-4 and D-7 and ADR 0073 (which supersedes D-3.6 for a model race), the app's
half. The lap race's setup offers *AI bots* only while
the rider's instance says it offers its local model (`GET /v1/analysis/tactics`), and asks the
consent there, naming the instance and the model's address (`StageChooser.tsx` §`AiBotsControl`).
A race chosen with them and a consent recorded keeps a `LapRaceModel` (`game/lap-race/model-race.ts`):
every 4 s of race time, between frames and one call at a time, the race state
(`modelTacticsInputOf`, checked first by the instance's own reader) goes out through
`game/lap-race/model-tactics-port.ts`, over the sealed session and the one instance module. The
reply is logged at the race time it comes back and checked again on the device
(`readModelTacticsAnswer`); a decision applies from the next tactics window and lapses after 10 s.
Late (over 8 s of race time, or still out that long), invalid, refused, failed or unreachable, it
applies nothing and the bots ride their seeded choice. A refused start means AI bots are not
available for that race, which the standings say. The race never waits.

The moves are ridden by `@onyourleft/domain` §`applyModelMoves` (`lap-race/model-race.ts`): before
the tick that opens a window it hands a bot the tactics memory `decideTactic` would have written,
and the tick rides it through the bot's own capacity. **The body's limits sit outside the strategy
seam** (an exhausted bot keeps its seeded choice; `spendableWatts` caps every target, an effort
level's included), and **the strategy sits behind one**, `ModelMoveStrategy`. Since bot-code
version 3 that is `ADR_0074_MOVE_STRATEGY`: ADR 0073's, which refuses nothing (a W′-floor gamble, a
flyer on any lap, an attack held as long as the model names it and a kick anywhere are all ridden,
and a `follow` or `chase` of a racer up the road is ridden as a chase to them, of one behind as
sitting in, ADR 0073 D-3), with a sprint backstop: a bot the model has not sent on its kick by the
time it reads itself inside its launch rides its own kick, and a kick near the line holds to it
(ADR 0074). ADR 0073's and ADR 0071 D-3.6's rules stay behind the seam as `ADR_0073_MOVE_STRATEGY`
and `ADR_0071_MOVE_STRATEGY`, used by no race. The model is shown the line as each bot misreads it, the reading seeded `decideTactic`
launches on (#2705, D-3.5), each bot's racing style dealt from the seed, whether it is
blown, and the rider's own state (D-5); since #2794 it is also shown the course ahead of the
leading bot, once for the race (`@onyourleft/domain` §`ModelTacticsCourse`, read by
`route/course-ahead.ts`: the next climb and descent before the line, each 3 % or steeper for
200 m or more within 5 km, the lap's metres and climbing left, and the grade of the last 500 m);
the instance's prompt is guidance, not rules (`tactics-prompt.ts`, `tactics-7`).

**Since bot-code version 7 the model is asked about one bot at a time, and its `sit-in` is no
opinion** ([ADR 0081](adr/0081-ai-bots-asked-one-at-a-time-from-a-menu-and-sit-in-is-no-opinion.md), Accepted, #2836). On the owner's race of 2026-11-18 five of seven
bots were answered `sit-in` every time, and each `sit-in` was written over the bot's seeded
tactics. Now `ADR_0081_MOVE_STRATEGY` writes nothing for a `sit-in`, so `decideTactic` chooses for
that window as in a seeded race (a model that only says `sit-in` rides the seeded race to the bit),
and ADR 0074's backstop stands behind every other move. The race asks about the next bot round the
field that has something to choose, a second apart at most and one call out at a time
(`model-race.ts` §`askLapRaceModel`); the ask is made by `@onyourleft/domain` §`modelTacticsAsk`
from the race read off in full (`modelTacticsRaceOf`), with the bot's cue words and a menu of two
to four moves (`modelTacticsOffer`: by its style, the terrain, its W′ and its place; empty for a
blown bot, one inside its launch, or one with only sitting in to offer, which costs no call). The
model answers a reason word and a move from that menu; the target of a `follow` or `chase` is the
menu's. A decision holds 10 s **for the bot it names** (`modelMovesInForce`). The record also
keeps who each bot is (style, personality, skill), what each call was about (seat, place, cues,
menu, reason word) and every change of move with who chose it (`model`, `seeded` or `instinct`),
which no replay reads.

**Since bot-code version 5 the cadence is the tablet's** (ADR 0076 D-11, #2759): an answer is late
past 8 s of race time and a decision holds 10 s, because the round trip through the instance's
tunnel put 41 of 46 answers past the old 5 s on the owner's tablet. The input is trimmed for the
model's latency: no `legs` (the style decides them since ADR 0076 D-3) and no count of racers, gaps
in whole metres, the grade in whole percent and W′ to a tenth; the answer's schema lets only a
`follow` or a `chase` name a `target` and lists at most one move a seat, and the instance caps an
answer at 256 tokens.

**Since bot-code version 4 a model race deals its own field** ([ADR 0076](adr/0076-ai-bots-race-with-bodies-that-fit-their-style-and-a-spread-of-strength.md), #2759;
`@onyourleft/domain` §`lap-race/model-field.ts`). Each racing style brings the pace whose legs fit
it and a body: a mass (a climber light, a sprinter heavy) and a strength dealt from 1 − 12 % to
1 + 12 % of the tier, the field scaled so its mean CP in W/kg is the tier's. The physics rides each
bot at its own mass (`physics` §`lapRaceBotPacerPlan`), 7 W/kg is at that mass
(`wbal.ts` §`botCeilingWatts`), and the standings show W/kg at it. The model is told how each bot
compares with the field on the flat, a climb, a sprint and in punch, in closed words
(`modelFieldStrengths`), and an effort never softens an `attack`, `chase`, `flyer` or `kick`
(`tactics.ts` §`BOT_HARD_TACTICS`). A seeded race keeps its one-body field, to the bit.

The record (`LapRaceModelRecord`: seed, `LAP_RACE_BOT_CODE_VERSION`, the log, and the rider's
effort distance, W/kg, lane and item use at every tick) is kept with the ride as
`RideFacts.lapRaces`, at store schema version 22 (`migrations.ts` §`ACTIVITY_LAP_RACES`, whose
`down` drops it); it is held by the recorder in memory, not in the checkpoint, so a ride recovered
after a crash is saved without it. No sync rule sends it. `model-race-replay.test.ts` replays
committed races from seed and log to the bit, and holds their outcomes in `model-race-golden.json`
keyed by version, append-only. `lap-race-wiring.test.tsx` rides AI bots told, in every window,
moves ADR 0071 refused and ADR 0073 rides, at every effort level, and holds the trainer's writes to
an ordinary ride's, draft off and on.

#### AI-pacer decisions — #2712

[ADR 0072](adr/0072-a-model-directs-the-bot-pacer-during-a-ride.md), and since #2835
[ADR 0083](adr/0083-the-device-decides-the-ai-pacers-intent-and-the-model-writes-the-line.md): **the
device decides what the pacer does, and the model writes only the line.** A device riding with an AI pacer
asks `POST /v1/analysis/pacer/decide` with `{ input }`, `@onyourleft/domain` §`ModelPacerInput`
(the pacer's W/kg, what it is doing — its intent, by how many percent and the seconds held — and why,
a `reason` from a closed list, the rider's gap, W/kg and draft, the grade
ahead, the metres to the finish, the seconds ridden; since #2760, each only when its sensor is
live, the rider's 3 s and last-minute power with its zone, trend and seconds at or above threshold,
cadence, and heart rate with its zone and trend, and up to three of the model's own last lines;
since #2794, the course ahead, by `route/course-ahead.ts`: the next climb and descent, each 3 % or
steeper for 200 m or more within 5 km, and the climbing left to the finish or in the lap; since
#2835, the gap in seconds, how long the rider has been where they are, and how the gap, power,
cadence and heart rate drifted, as numbers —
no coordinate, no name, at most 2 048 characters), through the same gates, consent, slot and rate limit as a tactics decision
(`analysis/tactics.ts` §`pace`), and one call with `pacer-prompt.ts`'s body (`pacer-6`): no tools,
`think: false`, `format` §`modelPacerAnswerSchema`, and a user message that is §`pacerStory`'s one
sentence, written on the instance from the state's closed fields, then the state. The answer is read
by §`readModelPacerAnswer` — **one line and no other field**, screened by §`pacerSayProblem`
(80 characters, no digit but a cadence or power target, no markup, no metric trademark, no medical
wording) — and read again on the device (`instance/pacer-port.ts`). `POST /v1/analysis/pacer/warm`
(§`warmPacer`) loads the model with that same prompt prefix when the rider turns the AI pacer on,
and takes no slot. On the device, `game/model-pacer.ts` decides every 5 s of riding (every second
of the first 30 s), whether an ask is out or not:
`pacer/device-rule.ts` §`pacerRuleDecision` picks the intent and how far it goes — `ease` by the
whole 20 % for a rider stopped behind; with the rider level or in the draft and never ahead,
[ADR 0082](adr/0082-the-ai-pacer-paces-the-terrain-with-the-rider-on-its-wheel.md)'s `ease` in
the last 300 m before a climb and `lift` on a descent and for 200 m over a climb's top
(§`pacerTerrainAt`); otherwise the gap, `hold` inside 2 s, and beyond it an `ease` for a rider behind
or a `lift` for one ahead, each growing with the gap to the whole of #92's envelope at 10 s (a chase
is 5 % at 3 s, the owner's ruling of 2026-11-20). The decision is put in force on the simulation at
once (`GameSimulation.directPacer`), which rides it through `advanceBot` as §`pacerAsRidden` says:
for the first 30 s up a ramp from the rider's own effort (`startFrom`, kept with the decision), and
after it, but never while it waits, with the surges and recoveries of §`pacerSurgeAt`: the plan and
the intent are held to the envelope, and a surge alone may take the pacer to 115 % for at most 15 s
(ADR 0092 D-4, the owner's second ruling of 2026-11-20). It asks for a line on the first decision, then no sooner than 30 s after the last ask and
only for a new reason, or after 60 s (§`lineDue`), and never waits: **a failed, late or void answer
costs a line, never the pacing**, and a line that nearly repeats one of the last ten shown, or says
the opposite of the intent, is not shown. A decision that asked is logged when its answer settles,
with where the rider was, the rule that set the intent and a word for what became of the line; one
that did not is logged `unasked`, after any ask still out. The HUD's *Pacer power* reading
(`hud/fields.ts` §`pacerPowerReading`, on a tablet) shows the watts the pacer's tick rode and what it
is doing (`pacer-doing.ts`). Nothing of it reaches the gradient session or a
trainer write: `game/model-pacer-wiring.test.tsx` compares a directed and an undirected ride write
for write. The log is kept with the ride as `RideFacts.pacerModel` under
`MODEL_PACER_CODE_VERSION` 3, and the line is never kept.

### A room, from the client: `apps/web/src/net/`

[#782](https://github.com/openzigs/onyourleft/issues/782) and
[#783](https://github.com/openzigs/onyourleft/issues/783) put the client's half of a room in
`apps/web/src/net/`, platform-free except through what it is handed:

| Module | What it decides |
|---|---|
| `room-session.ts` | one room, joined and kept joined: the hello and its single-use ticket, a power report every 500 ms (which is also the keepalive, ADR 0037 D-8.1), and rejoining with a fresh ticket inside the room's 60 s window. Refusals are final; a lost socket is retried. Since [#3750](https://github.com/openzigs/onyourleft/issues/3750) four frame intervals with no frame, while the page is visible, are a lost link too, and the app coming back to the front looks at the link at once: a dead one is rejoined with the backoff reset, or given up when the rider was away past the window on a clock that kept running |
| `foreground-port.ts` | since #3750, whether the app is in front of the rider and when it comes back: the page's `visibilitychange` (what the shell's resume reaches the page as) and `online`. `main.tsx` hands it to the room port, so nothing under `net/` imports a native plugin |
| `room-port.ts` | what the game may ask of a room, and the one production implementation. It mints the ticket and opens the socket **through `instance/instance-transport.ts`**, the one module the client may reach an instance through (ADR 0036 D-3 (a)) |
| `snapshots.ts` | the room's newest frame, and where it has every rider **now**: each carried along the route at the speed it gave them, this rider too, for at most 2.5 frames. `game/room-ride.ts` §`drawnOthers` draws the others at the gap the room has and eases what the next frame corrects. ⚠️ Until [#4957](https://github.com/openzigs/onyourleft/issues/4957) ([ADR 0119](adr/0119-other-riders-in-a-room-are-drawn-now-at-the-gap-the-room-has.md)) they were drawn 1.5 frames ago, which drew the wheel a rider was on behind them |
| `interest.ts` | which K of the room's riders are drawn, with hysteresis so the set does not flicker |
| `correction.ts` | how far the room says this rider is out, and how that is applied: over 2 s, never backwards, the trainer's grade changing by at most 1 % a second |
| `rooms-port.ts` | since #784 and #785, what the game may ask about a rider's rooms: make one on a route of their own (refused before any request when any of it is in a privacy zone, `rooms/share.ts`), join one by its code and fetch its route by hash — checked against the room's `routeRef` before it is ridden — start a race, and read its result |

The screens are in `apps/web/src/rooms/`: `RoomPanel.tsx` on the game's picker (a room needs an
instance and a declared weight before anything is offered), `RaceResult.tsx` after a race the room
said is over, and `race-result.ts`, the one function that puts a result into words — W/kg beside
every other rider, the rider's own watts beside their own line alone. A race's rider is held on the
line (`game/simulation.ts` §`holdAt`) until the room's first frame; the countdown is counted on this
device's clock from when the room's `countdown` arrived. ⚠️ **The room's correction of a rider's
odometer stays uncapped** (#784's comment): the trainer is already protected — its grade is the
rider's own road's, changing by at most 1 % a second while a correction runs — and a legitimate error
after a 55 s drop is several hundred metres, so a cap that stopped a hostile room would also refuse
the honest case. What follows the odometer is the HUD's "To go", the gaps and where the rider is
drawn.

⚠️ **A room's paths come from one builder**, `instance-transport.ts` §`roomPath`, which refuses a room
id the instance could not route; `InstanceHttp.call` refuses a path with a dot segment, `?`, `#`, `%`
or `\`; and `RoomSession` refuses such an id for good before a ticket is asked for. Until #919's
review the ticket's path was built from the id unchecked and could steer the rider's bearer-token
POST. ⚠️ **No ticket without a declared weight**: a rider who has set none is told to, and is not raced
at a default (ADR 0028 D-1). ⚠️ `check:wiring` watches this directory since that review, for exports
and port methods only (docs/agents/wiring-gate.md §4j).

**Other riders' names on the road** (#783) are DOM laid over the world by `game/name-tags.ts`, not
drawn into it, so they cost the stylised world no draw call and the realistic world no triangle, and
both worlds get the same names through the same camera (`game/camera.ts` §`projectToFrame`). A name is
only what the HUD calls that rider: a race's room's public name (#774; a group ride's room sends none,
ADR 0051 D-3), or the seat label of the one rider *Follow* chose — never a figure. Names are drawn only
over riders the realistic world draws too (`rider-detail.ts` §`RiderDetail`), within 60 m,
at most eight, the followed rider's first, and a name that would cover a nearer one is left out. The
layer is `aria-hidden`: everything it shows is on the HUD as text.

### The realistic world: what is built, and how a rider chooses it

[ADR 0026](adr/0026-realistic-game-world.md) builds the realistic world in four layers and offers it
to a rider only when it is whole (D-12). Three of them landed together — #430, #425, #474 and #369,
asked for as one bundle by the owner — and layer 3, the structures, with #481.
⚠️ **Since [#475](https://github.com/openzigs/onyourleft/issues/475) a rider can choose it**, and a
reader who remembers this section saying *"nothing in the shipped app can reach any of it"* is
reading the old file: a **Game world** switch in Settings, kept on the device and **off by default
on every device** (D-3). Where each part lives:

| Part | Where | What holds it |
|---|---|---|
| The pipeline (#430) | `apps/web/tools/realistic/` — the sources and their licence pages, the input lock, headless-Blender scripts, `realistic:fetch` / `realistic:process [--check]` / `realistic:stage` | `ASSET007` (a derived asset records its input, input digest, script and pinned tool), `provenance.test.ts` (every committed file is the pipeline's, with the manifest entry its recipe produces), and `--check`, run by hand: every file reproduced **byte for byte** by Blender 4.4.3 twice running — which took one thread for Cycles and an ordered sum in the thinning to get to |
| The source list ([ADR 0049](adr/0049-open-asset-sources-for-the-realistic-world.md) D-10, [#1275](https://github.com/openzigs/onyourleft/issues/1275)) | `apps/web/tools/realistic/sources.ts` §`ADMITTED_SOURCES`, §`BARRED_SOURCES` — the ADR's two tables, which supersede ADR 0026 D-4's list — and §`admission`, which `realistic:fetch` asks about every URL it requests (licence pages, and the files Poly Haven's API resolves at run time) before the request is made, and `licenceVerdict` asks about the declared ones; since [#1278](https://github.com/openzigs/onyourleft/issues/1278) a redirect is followed only to an address it admits, asked before that request is made, and `fetch-assets.test.ts` runs the script's loop body (`readSource`) against a fake web to hold every guard where it is called. ⚠️ **Admitted is not adopted**: only Poly Haven and MakeHuman's own files are read today | `admitted-sources.test.ts` reads the ADR and fails when a row, a licence or a deciding ADR differs, and when a URL in `SOURCES` or in `inputs.lock.json` is not an admitted source's, or when a row's prefixes change (they are pinned). A new **source** is a superseding ADR, never a row added there |
| The assets | `apps/web/public/realistic/` → `dist/realistic/` — 17 files, 30.8 MiB when layers 1, 2 and 4 landed; 31 files, 33 264 450 bytes (31.7 MiB) with layer 3's structure surfaces, measured for #475. ⚠️ **Since [#618](https://github.com/openzigs/onyourleft/issues/618) every texture but the sky is KTX2** (35 files, 33 723 127 bytes, where #617's middle trees had taken it to 35 529 214; since [#624](https://github.com/openzigs/onyourleft/issues/624) 39 files, 33 758 239 bytes, with the bicycle's four drawn maps; since [#623](https://github.com/openzigs/onyourleft/issues/623) 42 files, 33 530 322 bytes, with the rider's three maps and a `rider.glb` 1 372 208 bytes smaller, the whole set 227 917 bytes smaller) and the Basis transcoder, 584 862 bytes, is copied beside them into `dist/realistic/basis/` — see below | `ASSETS.toml` rows, `ASSET001`–`ASSET007`; `realistic-assets.test.ts` in both directions |
| The budget (D-6) | `apps/web/src/game/realistic-budget.ts`, set from #457's 30-second device windows and **re-set from validation 0002 Part Z's twenty-minute soak by #475 — every figure stood**, and the driver's 310 MiB against a 136 MiB estimate is recorded there as the open finding | `realistic-budget.test.ts`, reading the committed bytes through `realistic-bytes-testing.ts` |
| The ladder (D-3) | `quality.ts` §`REALISTIC_LADDER`, §`nextWorldQuality` — above the stylised ladder, left for the stylised ladder's top and never re-entered; since #4933 it steps down within realism on the share of late frames too (`late-frames.ts`) | `quality.test.ts`, `late-frames.test.ts` |
| The renderer (D-9–D-11) | `three-renderer.ts` — both paths in one file: the HDRI as background and PMREM environment, solved against `world.ts`'s ambient share (`realistic-light.ts`); photographic road (the photograph a bounded grain on the gradient tint) and ground; `RealisticVegetationBelt` (nearest-N shrubs and rocks; since #617 the trees at three levels — full, middle, impostor — ranked together by `tree-levels.ts` — only the trees the camera can see — each hand-over one tree drawn at both levels and dithered in screen space, and each tree's move between levels paced over frames when the ranked set changes; since #639 each tree level one material whose layers are the scan's materials, so one draw call a level; since #621 every tree, shrub and rock — and every realistic structure — wears a seeded tint from `instance-tint.ts`, keyed by where it stands and carried in the instance colour's third channel, the same at every level of one tree); `RealisticRiderBelt` (MakeHuman body posed from `bicycle.ts` §`riderJoints`, since #5037 on the road bike modelled for it (`aero_bike.glb`, [ADR 0122](adr/0122-a-road-bike-modelled-by-a-script-here-with-maps-baked-from-it.md)), the rider's own near and every other a third of it, two meshes a level — the paint, and every other part, whose wheels, cranks, pedals and chain are moved in the shader by `aero-bike.ts`'s numbers; since #623 the body is dressed — the house kit, MakeHuman's CC0 skin detail and brows, an athletic build, a baked normal map with procedural creases and baked occlusion, three 1024² maps on one constructed material a rider whose jersey colour is that body's own kit uniform, set from `RIDER_KITS` — the house kit on the rider unless they chose another from `bicycle.ts` §`KIT_PALETTE` (#623's second half: a key on the athlete row, handed to the view by `GameView.setRiderKit`), `bicycle.ts` §`PACER_KIT`'s blue on the pacer and the ghost, because a tint multiplies and orange over teal lost #368's hue — added where the `orm` map's blue channel says — and the helmet and glasses are the file's own mesh, one instanced draw) | `realistic-renderer.test.ts` (jsdom), `game.browser.spec.ts` §"the realistic world" (a real engine: fallback, D-11 over a live scene, one-call road, the tint's contrast after AgX, the legs and the cranks, the step down; since #617 the triangles a frame submits against the hard swap, and — since #617's review — a still tree's frame-to-frame change in the picture across BOTH hand-overs, held to a fraction of the hard swap's from above and to a real hand-over from below, and the nearest tree in the picture drawn at full detail against the ranking before the review; since #621 two trees and two houses of one shape read back apart by their tints, and alike with every bound at nothing; the three bicycles' forks still apart by their tints; since #623 the rider's back read between a floor and a ceiling with the kit in its own mean colour as the control, its accent bounded both ways, the three backs still apart by their tints, and the pacer's red over its green and the ghost's blue over its green each bounded both ways; and the same back in a chosen palette entry, magenta, read red and blue over green, with the house kit told to the same view again as the control) |
| The precache (D-7) | `tools/precache/precache.ts` §`PRECACHE_EXCLUSIONS` — `realistic/` by rule | `precache.test.ts` and `offline.browser.spec.ts`, both ways |
| The choice (D-3, #475) | `game/world-preference.ts` (the device's `localStorage`, off unless it holds exactly `on`); `views/settings/GamesAndWorldGroup.tsx` §`GameWorldPanel`, the switch (Settings → Games and world since #3642); `game/GameView.tsx`, which reads it when a ride starts, asks the renderer's `loadRealisticWorld` only then, and feeds `nextWorldQuality` | `realistic-choice.test.tsx` (no choice, no load; a failed load or a hot device lands on the stylised top and says so; a ride ended before the world arrived is untouched), `SettingsView.test.tsx` §"the game world", and `realistic-offered.test.ts`: `GameView.tsx` is the ONE module the product ships that may name a way in, and it reads the choice |
| The fallback, said (D-7) | before the ride on the route picker and in Settings (`realistic-assets.ts` §`realisticWorldChosenText`), and on the stage when it happens (§`realisticWorldNotice`, §`REALISTIC_WORLD_LEFT_NOTICE`) for a standing notice's fifteen seconds | `realistic-choice.test.tsx` |
| The owner's page | `apps/web/browser/realistic.html`, staged into a local debug APK, unchanged | — |

**Water stays #459's shader on the realistic rungs, argued rather than defaulted** (#481): no D-4
source publishes a water surface, a tiled photograph of ripples is a frozen picture, and on a
realistic rung the shader reflects the HDRI's own zenith and horizon — `three-renderer.ts`
§`WaterBelt.update`. Since [#2701](https://github.com/openzigs/onyourleft/issues/2701) its ripples, in
both worlds, are five quasi-periodic waves scaled by three long gusts that also tilt the far water, so a
lake no longer repeats #459's 7.4 m tile — `three-renderer.ts` §`WATER_RIPPLES`, held by
`water-pattern.test.ts`. **What the soak left open** is filed rather than blocking the offer, because the
world is whole and off by default: the buildings had no openings
([#500](https://github.com/openzigs/onyourleft/issues/500), which cut them — see below), and the water's banding, bank and bridge
seam, plus a soak route with no lake and no wall
([#501](https://github.com/openzigs/onyourleft/issues/501)).

**The world's surfaces since [#870](https://github.com/openzigs/onyourleft/issues/870)** (bundle R2
of #615), and a reader who remembers the water reflecting only the HDRI's two bands is reading the
old file. All of it is the realistic rungs' alone; the stylised world did not move.

| What | Where | What holds it |
|---|---|---|
| The ground blended by verge, slope and tree line ([#627](https://github.com/openzigs/onyourleft/issues/627)) — two new CC0 surfaces, 512 px KTX2 | `game/ground-blend.ts`, `three-renderer.ts` §`photographicGroundMaterial` — from the `fields` attribute, the normal and the height the ground already had, sampled only where a share is above zero | `ground-blend.test.ts`; `game.browser.spec.ts` §"#627", with the rock blend off as the control |
| A steep bank's rock as a rock face, and ambientCG as a source the pipeline reads ([#1274](https://github.com/openzigs/onyourleft/issues/1274)) — ADR 0026 D-4 has admitted ambientCG from the start and nothing had used it. One CC0 surface, `Rock026`, 512 px KTX2: the slope's share of the stone wears it, and `rocks_ground_05` keeps the scree | `tools/realistic/sources.ts` §`ambientCg`, §`ambientCgVerdict` — the asset's OWN page has to offer the archive fetched, state CC0 and name a technique that MEASURED a real surface (an "approximated" asset is refused), and the archive is pinned whole in `inputs.lock.json`; `game/ground-blend.ts` §`stoneBlend`, `three-renderer.ts` §`photographicGroundMaterial` | `sources.test.ts` §"ambientCG" and §"the digest lock", `provenance.test.ts` §"the input lock"; `ground-blend.test.ts`; `game.browser.spec.ts` §"#1274", with the crag off and with the slope's rock off as the controls |
| A mapped town's render, concrete and flat roof ([#1548](https://github.com/openzigs/onyourleft/issues/1548), [ADR 0054](adr/0054-towns-from-real-map-data.md)) — three ambientCG CC0 materials at **1K**, colour and normal, encoded as they came; the owner ruled to raise `REALISTIC_BUILD_BYTES` from 40 to 43 MiB rather than shrink them to 512². Loaded with every structure surface and worn by no procedural kind: #1540's mapped buildings are their wearers | `game/realistic-assets.ts` §`TOWN_STRUCTURE_SURFACES`, §`surfaceRepeat` (the plaster is 2:1); `tools/realistic/sources.ts` §`TOWN_STRUCTURE_TEXTURES`; `game/realistic-budget.ts` §`REALISTIC_TOWN_SURFACES`, §`REALISTIC_BUILD_BYTES` | `realistic-budget.test.ts` (the build, the town's own ceiling, each map's aspect off disk), `realistic-assets.test.ts` and `sources.test.ts` §"#1548", `provenance.test.ts`; `game.browser.spec.ts` §"#1548 the new surfaces load compressed" (nightly), with #618's RGBA8 control |
| The house models a mapped footprint may be drawn as ([#1585](https://github.com/openzigs/onyourleft/issues/1585), ADR 0049's 2026-10-23 amendment) — GildedAge's RVA set and Orzechu's brick building with shop, CC-BY-4.0, downloaded by the owner and pinned by digest; thirteen GLBs of geometry and one 4096² ETC1S atlas, drawn in one call inside the mapped buildings' six, their triangles pooled in the structure term; `REALISTIC_BUILD_BYTES` 43 → 46 MiB | `game/house-models.ts` §`HOUSE_MODELS`, §`HOUSE_FIT`; `game/mapped-buildings.ts` §`selectMappedBuildings`; `game/three-renderer.ts` §`MappedBuildingBelt`; `tools/realistic/sources.ts` §`HOUSE_MODEL_SOURCES`; `tools/realistic/blender/process_house_models.py` | `house-models.test.ts`, `mapped-buildings.test.ts` and `mapped-building-belt.test.ts` §"#1585", `fetch-assets.test.ts` §"a placed house model", `provenance.test.ts` |
| The road worn: wheel tracks, patches by route distance, a dusty edge, worn paint ([#628](https://github.com/openzigs/onyourleft/issues/628)) — every colour term clamped to 0.04, solved from the 3.889 : 1 read with the wear off and a 0.01 allowance for the wheel track's specular term, to keep the gradient cue's 3.5 : 1 (worst case 3.519) | `game/road-wear.ts`, `three-renderer.ts` §`photographicRoadMaterial`; one float attribute, the across-position | `road-wear.test.ts`; `game.browser.spec.ts` §"#628", the wear off as the control |
| The water reflecting the scene's own PMREM environment, by Schlick's Fresnel, with the sun's glint clamped to white ([#629](https://github.com/openzigs/onyourleft/issues/629)) | `three-renderer.ts` §`reflectingWaterFragment`, §`WaterBelt.setEnvironment` | `realistic-water.test.ts`; `game.browser.spec.ts` §"#629", Fresnel held as the control |
| The broadleaf trees GENERATED to their budget rather than scans cut down to it ([#1283](https://github.com/openzigs/onyourleft/issues/1283), [ADR 0049](adr/0049-open-asset-sources-for-the-realistic-world.md) D-1) — two oaks and two hornbeams, each a seed of its species, made by the pinned EZ-Tree 1.1.0 from committed numbers and wearing ambientCG bark and scanned leaves; full level, middle level and impostor each made at its size. The conifers stayed scans until #1294, the next row: ambientCG publishes no needles the pipeline may take. The scanned broadleaves shipped beside them, behind the owner's page, until [#1293](https://github.com/openzigs/onyourleft/issues/1293) deleted them on the owner's ruling of 2026-11-26 (10 616 301 bytes of the build) | `tools/realistic/generated-trees.ts` (every parameter, every seed, each level's digest), `ez-tree.ts` (the one module that loads the generator, and refuses another version or a tree whose numbers moved), `blender/process_generated_tree.py`, `blender/impostor.py`; `game/realistic-assets.ts` §`REALISTIC_BROADLEAVES`, §`REALISTIC_TREES_DEFAULT` | `generated-trees.test.ts` regenerates every tree in CI and compares digests; `provenance.test.ts` §"the generated trees"; `realistic-textures.test.ts` §"#1283" loads the committed files through the product's loader and reads the levels, the breeze, the tint, the lit strip and the ground blob back; `realistic-budget.test.ts` §"#1283"; `realistic-assets.test.ts` §"ships no scanned broadleaf" (#1293) |
| The firs GENERATED to their budget too ([#1294](https://github.com/openzigs/onyourleft/issues/1294), [ADR 0049](adr/0049-open-asset-sources-for-the-realistic-world.md) D-1 and its amendment of 2026-10-12) — two seeds of the pinned generator's evergreen, each bough carrying cards cut from Poly Haven's photographed fir sprigs (`fir_tree_01`), which lie in rectangles of an atlas rather than a grid, and wearing the same asset's bark; 4 792 triangles where the scan is 23 996. The scanned firs still ship, behind the owner's page (`-generated-conifers`) | `tools/realistic/generated-trees.ts` §`FIR`, §`AtlasRect`; `sources.ts` §`POLY_HAVEN_TREE_MAPS`, §`GENERATED_TREE_WEARS`; `blender/process_generated_tree.py` §`atlas_cell`; `game/realistic-assets.ts` §`REALISTIC_CONIFERS`, §`REALISTIC_TREE_MAKING`; `browser/realistic/config.ts` §`LEVERS` | `generated-trees.test.ts` §"the fir is the generator's evergreen", §"an atlas of rectangles"; `sources.test.ts` and `admitted-sources.test.ts` §"what a generated tree may wear" (the ADR's amendment, both origins, the lock); `provenance.test.ts`; `realistic-renderer.test.ts` §"asks for the generated broadleaves" (which files a ride fetches, required); `realistic-budget.test.ts` §"#1294"; nightly `realistic-textures.test.ts` §"#1283" (the breeze, the tint, the lit strip and the ground blob on a fir) and `realistic.browser.spec.ts` §"tree levers" |
| The far band relit by the world's sun from a baked normal strip and the crown's shape; every plant swaying on the ride's clock, a VISUAL breeze that does not read the rider's wind ([#630](https://github.com/openzigs/onyourleft/issues/630)) | `tools/realistic/blender/process_tree.py` step 2b; `game/foliage-light.ts`; `three-renderer.ts` §`impostorMaterial`, §`withFoliageSwayOf`; `near-field.ts` §`nearPyramid`'s `grow` | `foliage-light.test.ts`; `game.browser.spec.ts` §"#630", unlit and one-time controls |
| Start and finish gantries, barriers and a "to go" board, lettered at load from the map's own glyph range in the rider's units ([#679](https://github.com/openzigs/onyourleft/issues/679)) | `game/gantry.ts`, `game/gantry-wording.ts` (every word), `game/banner-atlas.ts`, `three-renderer.ts` §`GantryBelt`; `SceneFrame.lines` | `gantry.test.ts` (every barrier corner against the drawn centreline on bending circuits and a hairpin, the tangent placement as the control), `banner-atlas.test.ts`, `GameView.test.tsx` §"#679"; `game.browser.spec.ts` §"#679", gantries off and mid-route as the controls |

Every one of these ends with the owner's tablet measurement (validation 0002 Part AH), listed on
[#733](https://github.com/openzigs/onyourleft/issues/733).

**The buildings' shapes are `apps/web/src/game/buildings.ts` since
[#500](https://github.com/openzigs/onyourleft/issues/500)**, and a reader who remembers a house as a
brick block under a gable built in `three-renderer.ts` is reading the old file. It is a pure
function from a kind and a shape to triangles sorted by what they are made of — walls with doors
and windows cut in, recessed 9 cm and framed, a plinth, overhanging eaves, a ridge, a house's
chimney — and **both worlds draw the same triangles**: the stylised belt paints each role
(`three-renderer.ts` §`STRUCTURE_STYLE`), the realistic belts dress it in #475's photographs and a
`glass` surface that is a material and no texture (`realistic-assets.ts`
§`REALISTIC_BUILDING_SURFACES`). Every building has two proportions, chosen by its seeded
`variant`; every vertex stays inside `settlements.ts` §`STRUCTURE_FOOTPRINTS`, so where anything
stands did not move. The realistic structures went from 15 meshes to 35 (`realistic-budget.ts`
§`REALISTIC_STRUCTURE_MESHES`, which says what that costs in draw calls), and a structure's triangle
budget from 96 to 640, held under the lightest house the stylised world already draws.
⚠️ **Since [#506](https://github.com/openzigs/onyourleft/issues/506) the realistic rungs carry 36
structures a frame where the stylised ones carry 240 and 120** (`realistic-budget.ts`
§`REALISTIC_STRUCTURE_ITEMS`): at 640 triangles a building, 240 of them put the worst realistic
frame at about 450 000 against a 300 000 budget, and the budget's sum had left structures out. Every
building is still listed before any field boundary, so what the realistic world gives up is the far
walls, hedges and fences.

**The scenery stands IN the ground since [#620](https://github.com/openzigs/onyourleft/issues/620)**,
and a reader who remembers a realistic tree or house on grass as bright right up to its trunk or
wall is reading the old file. Two changes, both near-free:

- **A ground blob under every realistic tree, shrub, rock and structure drawn as a mesh** —
  `apps/web/src/game/ground-blob.ts` decides where (thrown from `world.ts`'s one sun through
  `contact-shadow.ts` §`sunThrowPerMetre`, the projection the riders' blob uses, shared rather than
  copied; on the landform triangle under the blob's middle — on the sheet nearest the caster's foot
  where a hairpin's two overlap, and in the foot's plane when the middle is thrown over the road;
  clipped at the road's edge by two half-planes, one per stretch of road in reach), and
  `three-renderer.ts` §`GroundBlobBelt` draws them: **one draw call, two triangles a blob, no
  texture, no shadow state**, realistic rungs only. At most `realistic-budget.ts`
  §`REALISTIC_GROUND_BLOBS` (62) a frame, **counted in the frame's triangles** — 124 of the 1 350
  the structures had left. The furthest tree with a blob fades it as it nears the next tree back,
  because #617's hand-over measured it popping on in one frame otherwise. The ground's own columns
  are 4 to 9 m apart beside the road, which is why this is not baked into the ground's colours.
  The owner's page switches it off with `?layers=-grounding`. ⚠️ **What holds the clip is two
  gates**: `ground-blob.test.ts` holds `roadClip`'s planes on a hairpin through `keptByRoadClip`,
  a TypeScript twin of the shader's test; the SHIPPED GLSL is held by `game.browser.spec.ts`
  §"#620", which forces a plane through a blob's middle in the harness (`game-harness.ts`
  §`groundBlobClip`) and reads one half dark and the other not, with a no-op control. Until #686's
  review only the twin was held, and inverting the shader's offset left every gate green.
- **The rock's ambient occlusion is baked**, the way the trees' already was:
  `tools/realistic/blender/process_rock.py` bakes a Cycles AO into a per-VERTEX colour against a
  ground plane the export leaves out, so the boulder is dark at its foot and between its lobes.
  Same 2 400 triangles and the same two 512 px maps; the file is 16 984 bytes larger (its
  `COLOR_0`, four normalized 16-bit channels a vertex — three floats, until #686's review, cost
  25 380).
  ⚠️ A per-CORNER bake split 2 103 vertices into 4 095 and nearly doubled the file; the script says so.

⚠️ **A blob is blended over the ENCODED pixel**: three tone-maps and sRGB-encodes inside each
material's shader when it draws to the canvas, so a blob of alpha 0.3 takes 0.3 off the displayed
pixel, not off the light. `game.browser.spec.ts` §"#620" reads that back and holds it from both
sides.

**The textures stay compressed on the GPU since
[#618](https://github.com/openzigs/onyourleft/issues/618)** (ADR 0026 D-8's 2026-09-27 amendment),
and a reader who remembers the realistic set as JPEGs and PNGs that three decoded to RGBA8 is
reading the old file. Every realistic texture but the HDR sky is **KTX2 (Basis Universal)**: colour
maps ETC1S, normal maps UASTC, a GLB's maps inside it under `KHR_texture_basisu`, all made by the
D-5 pipeline with a second pinned tool, KTX-Software `ktx` v4.4.2 (`tools/realistic/sources.ts`
§`PINNED_KTX`, `encode-ktx2.ts`), byte-stable, so `realistic:process --check` still reproduces every
byte. `three-renderer.ts` §`compressedRealisticLoaders` hands them to three's `KTX2Loader`, which
transcodes each in a worker to what the device's GPU samples — **ETC2 RGB, ETC2 RGBA and ASTC 4×4
on the owner's tablet**; BC7 on a Linux desktop, where `KTX2Loader` itself turns ASTC and ETC off;
RGBA8 only where nothing compressed is offered, which `realisticTextureFormat` labels a fallback.
The world is loaded before any view exists, so the device's formats are read off a throwaway WebGL 2
context. The transcoder — Binomial's Apache-2.0 v1.50, with Zstandard's BSD-3-Clause decoder
compiled in, vendored inside the MIT `three` where `DEP001` cannot see it — is **copied out of the
pinned `three` into `dist/realistic/basis/`** by `tools/basis/transcoder-plugin.ts`, under the
realistic set's own precache exclusion, never committed and never from a CDN; the same plugin takes
`KTX2Loader`'s two default `new URL(…, import.meta.url)` expressions out of the build, which would
otherwise have put a second copy in `assets/` and so in the precache. The credits screen's
licence-copy section and the third-party notices name it. Estimated texture memory
(`realistic-budget.ts`) is **59.3 MiB** where it was 136: the sky and its prefiltered environment
40.0 of it, out of #618's scope, and everything else 19.3. What the tablet's driver holds is
validation 0002 Part AH's #618 rows. Held by `realistic-textures.test.ts` (the real loader, the
real `.wasm` and every committed file, on a device offering ASTC and ETC and — the control — one
offering nothing) and `game.browser.spec.ts` §"#618" (the upload formats read off the GL calls,
with an RGBA8 control).

**The realistic fog leans towards the sky in the direction a rider looks, and thickens in a valley,
since [#622](https://github.com/openzigs/onyourleft/issues/622)** — and a reader who remembers #544's
fog as *one colour for every direction* is reading the old file. At load, `realistic-light.ts`
§`skyHorizonTable` reads the HDR's band just above its skyline (#544's `REALISTIC_HORIZON_BAND`) in
16 directions; nothing reads the sky per frame. `three-renderer.ts` §`withAtmosphere` replaces three's
`fog_fragment` on the **realistic materials only** (ADR 0026 D-3): the fog's colour is the one #544
colour blended by `REALISTIC_FOG_DIRECTION_SHARE` (0.5) towards the table at the fragment's world
azimuth plus `skyRotation`'s turn, and its density rises by up to `REALISTIC_VALLEY_HAZE` (1.25×)
below the middle of the route's elevation (`landform.ts` §`HorizonRelief.middle`). 16 `vec3`
uniforms, 192 bytes, and about a dozen ALU in a chunk every realistic material already runs: **no
texture, no pass, no draw call, no triangle**. The horizon ring takes the same directional colour on
the CPU, segment by segment, so it still meets the fog. Two fogged materials are shared by both
worlds and keep three's own fog — the water's (#629 is where the water meets the realistic sky) and
the riders' contact shadows. **A grade since #4639**, inside AgX through three's `CustomToneMapping` hook, with a clear day's stronger sun, weaker sky and thinner haze (`realistic-look.ts`, ADR 0117); until then AgX alone was kept, on the owner's ruling on [#701](https://github.com/openzigs/onyourleft/issues/701), and `realistic-light.ts` says why. **Soft shade since #4682**, worked out on the device (ADR 0117 D-5, `shade-window.ts`): two small textures in a window about the rider, the plants and buildings the frame already lists drawn into them as stand-ins every 24 m, one piece a frame, and read by the ground's, the road's and the paths' programs. It is not a shadow map and adds no light. Only the realistic ladder's top rung works it out.
Held by `realistic-light.test.ts` (the table, the wrap, the turn, the haze), `realistic-renderer.test.ts`
(which materials are taught, and what is spliced) and `game.browser.spec.ts` §"#622", which predicts
each probe's pixel from the numbers the shader was handed — three mixes fog in the output space
after everything else, so the prediction is exact — and holds it from both sides, with the table
flattened as the control. Whether it helps or fights #544's lifted ridge is the owner's, by eye, in
validation 0002 Part AH §"The #622 rows", after Part AG.

**Other real riders in the realistic world (#783).** A realistic frame draws **2** of the remote riders
in the realistic body, the next **23** with the stylised rider (24 until #5003), and no more; the
stylised world draws the room's whole K. Since #5003 the two are held from frame to frame: a rider
keeps the realistic body until another, in view, has been clearly nearer for some seconds, and a
rider in view dissolves from one body to the other, drawn as both, which is what the 24th is kept
for. `realistic-budget.ts` §`REALISTIC_REMOTE_RIDERS` and
§`REALISTIC_REMOTE_STYLISED_RIDERS` carry the arithmetic against D-6's triangle ceiling, and
`rider-detail.ts` §`RiderDetail` is the rule. ⚠️ **This is not a D-3 exception**: D-3
forbids a *pack asset* from one world beside one from the other, and the stylised rider is not a pack
asset — it is `bicycle.ts`'s own geometry — which is also what #783 asks for (*"drawn with the
stylised rider or an impostor, per a stated rule"*).

## Spike write-ups

A spike is **not a decision**. It is a dated measurement that a decision may rest on, and it ages the
way a measurement does — nobody amends one, and a later run that contradicts it is a second
write-up. They live in `docs/spikes/NNNN-kebab-case.md`, and `ADR003` and `ADR004` are scoped to
`docs/adr/` and do not apply to them — a spike has no Status and no Decision to be missing.

⚠️ **A spike number IS gated now, and a reader who remembers this paragraph saying it is not — and
that the table below is therefore the only check — is reading the old file.**
[#493](https://github.com/openzigs/onyourleft/issues/493) gave
`scripts/check-repo-rules.sh` three rules: **`SPIKE001`** fails the build when two files here share
an `NNNN` prefix, **`SPIKE002`** when a filename is not `NNNN-kebab-case.md`, and **`SPIKE003`**
when `docs/spikes/` is absent or empty, which is what stops the first two walking nothing and
reporting clean for ever. They are **siblings of `ADR001` and `ADR002` rather than a widening** of
them: `ADR001` tells the reader to renumber the file that has not merged, and `docs/agents/conventions.md` §7 says
of a spike *"Do not renumber one"* — the unmerged file takes the **next free number** instead, and
nothing is renumbered.

**The hole those rules close was real and was hit twice**, both live on 2026-09-22 and both caught
by a person reading two diffs: [#471](https://github.com/openzigs/onyourleft/pull/471) proposes a
second `0005` against a `main` that already has one, and **0006 was proposed twice by two branches
running in parallel**. Two differently-named files at one number are two new files, so git merges
them clean — which is why a uniqueness rule written against filenames rather than prefixes would
have passed the exact shape that shipped.

**The table below is still what to read before taking a number**, because it is the only thing that
knows which numbers an *open pull request* has claimed; the rules see the tree, not the branches.

| Spike | Question | Answer | Evidence |
|---|---|---|---|
| [0001](spikes/0001-segment-matching.md) | Which of two segment-matching approaches should #66 build? ([#65](https://github.com/openzigs/onyourleft/issues/65)) | Geometric matching against the athlete's own trace — but two of #64's endpoint parameters have to change first, and the road-graph approach is deferred rather than rejected | `packages/matching`, measured 2026-09-07. ⚠️ **That package is gone**: #66 acted on the recommendation, hardened the algorithm into `packages/domain/src/segment/` and deleted the prototype. The write-up carries a dated note saying which of its numbers no longer describe the shipped code |
| [0002](spikes/0002-background-recording.md) | Which of #15's six acceptance criteria can be verified from this environment at all? ([#15](https://github.com/openzigs/onyourleft/issues/15)) | Two of six. Criteria 5 and 6 were checked and the checks committed; 2, 3 and 4 need a phone, a real trainer and — for 4 — a Mac and a paid Apple Developer membership, and 1 is true today but was not asserted | Read against the repository on 2026-09-09. Records the hole it found in `SCOPE001`: the rule never scanned `package.json`, so an ANT+ **dependency** — a word #15's fifth criterion names — passed a rule described as what stops the scope quietly returning |
| [0003](spikes/0003-segment-prefilter-margin.md) | What does padding the segment prefilter's cover cost, now that an unpadded one has been found not to be conservative at a cell boundary? ([#291](https://github.com/openzigs/onyourleft/issues/291)) | A 100 m margin on the corpus side adds 10–16% to the candidates reaching stage 2 and takes a segment's index from 1.45 cells to 2.11; the one-cell halo #291 proposed adds 57–123% and takes it to 10.35. Spike 0001 §3's headline — fan-out bounded by the ride rather than the corpus — survives the padding | `prefilter-fanout.test.ts`, measured 2026-09-15. The second write-up spike 0001 §3 needs, because that measurement rests on an unpadded cover and a spike is never edited |
| [0004](spikes/0004-cold-load-first-painted-tile.md) | What does a map cost a rider on a cold cache, against the archive #53 published rather than against a loopback fixture? ([#63](https://github.com/openzigs/onyourleft/issues/63)) | First painted tile at a median of 525.6 ms, which is ~320 ms more than the same page against a loopback archive — close to ADR 0010 D-1's ~300 ms estimate and slightly above it. Every response was `cf-cache-status: DYNAMIC`, so none of it was edge-cached | `map.browser.spec.ts`'s hosted block, seven runs each side, measured 2026-09-16. Records the reading defect it found: a cross-origin resource with no `Timing-Allow-Origin` reports zero bytes, which the loopback measurement uses to mean "served from cache" |
| [0005](spikes/0005-live-racing-patent-read.md) | Is a LIVE race between riders — no replay of anything — inside the claims [ADR 0007](adr/0007-patent-posture.md) read, or others? ([#466](https://github.com/openzigs/onyourleft/issues/466)) | Outside ADR 0007 D4 as written, because D4 rules on **replay** and a live race replays nothing; but D4's silence is not clearance. Eleven granted US patents read first-hand on 2026-09-22, all Active. The **closest claim found is one ADR 0007 never read** — US 9,174,085 claim 1, the Peloton family's *live* multi-user comparison claim — and the whole distance to it is carried by **one** limitation, the *cycling class* delivered as video and audio from a server. Recommends a new ADR recording live-race constraints in D2's shape, and counsel on that one claim before any live-racing code is written | Claim text read from the granted patents through Google Patents, 2026-09-22; reproduce command in §1.3. ⚠️ **Not legal advice and not a freedom-to-operate opinion.** Records two corrections in ADR 0007 D7's shape: #466's own body understates what '886 claim 19 requires, and the Peloton family has **seven** granted US members where ADR 0007 read two. ⚠️ **§5 gained a dated note on 2026-09-22** ([#488](https://github.com/openzigs/onyourleft/issues/488), Q6): **Question A was NOT bought**, by the owner's decision on risk, and B and C are not bought either — so a reader who remembers counsel being pending is reading the old file, and the residual risk is accepted rather than resolved |
| [0006](spikes/0006-camera-bike-fit-patent-read.md) | Are the granted claims of **US 12,499,571** — or its neighbours — over the camera bike-fit analysis [#377](https://github.com/openzigs/onyourleft/issues/377) proposes? ([#381](https://github.com/openzigs/onyourleft/issues/381)) | **Outside all three of its independent claims on four elements** — a calibration factor, a calibrated model, a mobility assessment, and *selecting the sporting equipment from one or more models of sporting equipment* — and three of the four are absent for reasons that pre-date the patent being read, which is [ADR 0007](adr/0007-patent-posture.md) D2's test for a real design-around. Element (h) is a **closed Markush group of exactly two formulae**, one needing the rider's height in centimetres and the other a physical marker, so this is **a narrow claim wearing a broad title**. Shimano's US 9,381,417 needs *"at least three markers configured to be attached to a rider body"* and Giant's US 10,704,890 needs both affixed emitters **and** a stereo pair, so markerless single-camera is outside the incumbents' art by construction; Wahoo's US 11,534,657 is about sizing an **adjustable stationary bicycle device** from a photograph of a **bicycle** and is not about a rider at all | Four granted US patents, claim text read in full for every independent claim, 2026-09-22. ⚠️ **Not legal advice and not a freedom-to-operate opinion**, and the favourable conclusion is the one most likely to be mistaken for clearance. Records a correction in ADR 0007 D7's shape: **the title #381 and #377 both give for '571 is the marking page's, not the granted patent's** — the page under 35 U.S.C. § 287(a) does not reproduce the patent's own first line, which is the sharpest available demonstration of why claims are read rather than inherited. Ten further documents are listed **seen and not read**. ⚠️ Google Patents began returning **HTTP 503 to everything** after eleven fetches, and the extraction pipeline prints nothing and exits 0 on the error body — two of the four were read from the USPTO print server **by eye**, because it is a scanned image with no text layer |
| [0007](spikes/0007-race-room-under-workerd.md) | What does **one 50-rider race room** cost in CPU, memory and bandwidth, and does [ADR 0028](adr/0028-racing-fairness.md)'s re-simulating room run at all? ([#464](https://github.com/openzigs/onyourleft/issues/464)) | It runs, and the arithmetic is not what would limit it: an hour of 50 riders at 1 Hz cost **1.05 % of one core**, with re-simulating everybody only **45 %** of that — **the messages cost more than the physics**. Fan-out is **O(n²) in bytes** (4× the field is 15.4× the bytes) where CPU is near-linear. ⚠️ **Latency is two numbers**: what a rider waits is **p50 510 ms**, almost all of it cycle wait on the 1 Hz tick, while `workerd` itself answers in **2 ms**; quoting either alone misleads. Doubling the **ingest** rate alone halves the staleness for no outbound cost — and is the half Cloudflare bills | `workerd` 1.20260922.1 on an M4 Pro, measured 2026-09-22, with `packages/physics` doing the re-simulation. ⚠️ **No bill, no deployment, no account, no VM and no real network** — [ADR 0002](adr/0002-local-first-architecture.md) decision H's billing test is **still outstanding** and #464's first criterion is unmet, which is why its pull request says `Refs #464`. **No server ships** (owner decision D6); the code was built in a temporary directory and is committed nowhere, and `workerd` is in no manifest. Records the defect it caught in itself: a `/stats` read addressed to a different Durable Object than the sockets used, which is `docs/agents/quality-gate.md` §5's *wrong key prefix* in a networked room. ⚠️ **Numbered 0007 rather than 0006**: 0006 was claimed the same day by the camera patent read ([#381](https://github.com/openzigs/onyourleft/issues/381)) in a pull request opened an hour earlier, and a spike is never renumbered once it lands |
| [0008](spikes/0008-eu-uk-medical-device-read.md) | Does the **EU MDR** or the **UK** regime qualify the camera analysis [#377](https://github.com/openzigs/onyourleft/issues/377) proposes as a medical device? ([#495](https://github.com/openzigs/onyourleft/issues/495) Q2, which is [ADR 0030](adr/0030-what-the-app-may-say-about-a-body.md)'s own open question 2) | **Nothing read blocks it under ADR 0030's rules as they stand, and the margin is THINNER than the US read produced.** In the EU the whole distance from a worked **class IIa** example is carried by **R5** — MDCG 2019-11 Rev.1's sub-rule 11a names *"a device intended to prevent the risk of illnesses or pathologies by analysing physiological parameters (e.g. placement of the dorsal vertebrae…)"*, and nothing but the prevention claim separates the two. ⚠️ **#495 Q1's wider claim helps here and costs in the US**: *"wellness or fitness apps"* is a **named exclusion** in that guidance, so a product claiming a fitness benefit describes itself in the guidance's own words. If it qualified at all the working assumption is **class IIa**, not the comforting *"all other software is class I"* — the guidance says sub-rule 11a is *"generally applicable to all MDSW"*. The **UK has diverged by standing still**: GB is on the Directive-derived UK MDR 2002 where a qualifying product of this shape is **class I, self-declared** under Rule 12, while **EU MDR applies in Northern Ireland**, so one APK on Play does not avoid the EU analysis | Seven documents fetched to disk, hashed and quoted, 2026-09-23: MDR as adopted **and** consolidated at 2024-07-09, MDCG 2019-11 **Rev.1**, the superseded 2019 text, MHRA's stand-alone software guidance v1.10f, UK MDR 2002 reg. 2, and MHRA's regulating-devices page. ⚠️ **Not legal advice and not a regulatory opinion.** Records a correction in ADR 0007 D7's shape: **the Commission's own site still serves the superseded October 2019 MDCG text at a URL a search returns**, byte-identical from two URLs, and the passage this spike turns on is only in Rev.1 — so a guidance citation needs a revision and a date, not a number. Article 2(1) and Rule 11 were compared as strings between the adopted and consolidated texts and are **identical**. ⚠️ Two gaps named: the **EU AI Act was not read at all**, and Article 2(12)'s *intended purpose* reaches the **store listing and the README**, which no gate here scans |
| [0010](spikes/0010-on-device-pose-model-cost.md) | What does a pose model cost on the Pixel Tablet at 5 pictures a second **while the trainer game renders**, and whose weights may this repository ship? ([#385](https://github.com/openzigs/onyourleft/issues/385)'s on-device half, for [#530](https://github.com/openzigs/onyourleft/issues/530)) | In a Web Worker on the CPU, every model measured cost the ride **no frames**. On the main thread every one missed 191–203 vsyncs in 40 s. The cheapest beside the ride was MediaPipe Pose Landmarker lite on its CPU delegate, at 65.8 / 80.9 ms p50 / p95 per picture over a ten-minute soak (57.9 / 73.6 in its best 40 s run). MoveNet's weights are **Apache 2.0 at Google's own Kaggle page and model card**, which settles what #328 left open. RTMPose states no weights licence and fails closed. The same inference costs 2.3–2.7 times as much at 5 per second as back to back | Chrome 153 on the tablet, 2026-09-25, with the product's renderer from `realistic.html` as the load. ⚠️ **The accuracy half of #385 was not done**, because nobody could ride. Mostly Chrome: the two leading models were also run in the app's own WebView (§5.5), where `gfxinfo` frame p50 went from 10–12 ms to 13 ms on a scene lighter than #323's 24 ms, one run per row. The rest of its frame figures are missed-vsync counts, not `gfxinfo`. **0010 rather than 0009** because [#471](https://github.com/openzigs/onyourleft/pull/471), still open, claims 0009 |
| [0011](spikes/0011-webrtc-host-only-on-the-lan.md) | Can a WebRTC data channel open on the LAN with host candidates only, no STUN or TURN, as [ADR 0033](adr/0033-side-camera-link.md) D-1 needs? ([#532](https://github.com/openzigs/onyourleft/issues/532), **partial**) | For the three pairs measured, **works with a named condition**: at least one end must publish a raw private address. Chrome ↔ Chrome on one Mac, tablet Chrome ↔ Mac Chrome and the app's WebView ↔ Mac Chrome all opened in under 100 ms and carried 5 frames/s of 15–25 KB for 10 minutes with at most 1 frame lost in 3000. ⚠️ **The Android end, in Chrome 153 and WebView 153, cannot resolve a Chrome mDNS `.local` candidate** (`ERR_NAME_NOT_RESOLVED` in logcat). Pairs with Android in them connected only because Android published its raw IPv4 address and the Mac dialled it. Desktop Chrome hid its address behind mDNS until the page had camera access, which confirms D-1's expectation | One Pixel Tablet (Android 17), macOS Chrome 154, one TP-Link home router, 2026-09-25. ⚠️ **The pair #532 names, WebView ↔ WebView on two Android devices, is UNMEASURED**: there was one Android device. So its pull request says `Refs #532`, and no amendment is appended to ADR 0033. There was **no packet capture** (no root). The "nothing left the LAN" evidence is `iceServers: []`, every candidate pair from `getStats()`, Chrome's own WebRTC log and `nettop`, and §5 names what is still owed |
| [0012](spikes/0012-webrtc-webview-to-webview.md) | Can the app's WebView on one Android device open a host-only WebRTC data channel with the app's WebView on another, the pair [spike 0011](spikes/0011-webrtc-host-only-on-the-lan.md) could not measure? ([#532](https://github.com/openzigs/onyourleft/issues/532)) | **Yes, both ways**: points to **works with a named condition**, the condition being that the router must not isolate Wi-Fi clients (not tested). Both WebViews published their **raw private IPv4 address**, never a `.local` name, TCP or IPv6 candidate, so nothing had to be resolved and 0011's mDNS failure never arises. Either device could dial the other alone; withholding both ends' candidates never opened. Channels opened 72–158 ms after the answer was applied, over all 15 opened runs. Two 10-minute streams, 5 frames/s of 15–25 KB phone → tablet: 6000 of 6000 frames, none reordered, echo RTT p50 64–72 ms. Camera access on the tablet changed nothing, in either order, though its page already had an earlier camera grant, so that is not a clean before/after; the phone published its raw address with no camera access at all | Pixel Tablet and Pixel 8, both Android 17 and WebView 153.0.8010.36, debug builds of the app, one TP-Link router on 5 GHz, 2026-09-25. ⚠️ **No packet capture** (no root), so #532's third criterion is still open (its remainder is tracked in [#541](https://github.com/openzigs/onyourleft/issues/541)), its pull request says `Refs #532`, and no amendment is appended to ADR 0033. The egress evidence is `iceServers: []`, both ends' `getStats()`, both devices' socket tables for the app's uid, and `logcat`. The phone's camera was not opened (the app does not hold `CAMERA`), and client isolation, a release build and other Android versions are untested |
| [0013](spikes/0013-race-rooms-on-a-small-linux-box.md) | Does [spike 0007](spikes/0007-race-room-under-workerd.md)'s race room hold up on a Linux box shaped like [ADR 0002](adr/0002-local-first-architecture.md)'s floor and reference, for an hour and for many rooms at once? ([#464](https://github.com/openzigs/onyourleft/issues/464)'s second criterion) | The hour runs on the 2-vCPU / 4 GB floor at **1.70 % of one vCPU**, **269 MiB** peak and **84.6 MB** on the wire out, with every message accounted for in both directions. ⚠️ **One `workerd` process is one core**: its main thread did all the work, it was healthy at 6 000 riders (51 %) and fell apart at 12 000 (99.6 %, tick lateness p99 2.1 s), so a four-vCPU box needs four processes and a router nobody has written — four carried the same 6 000 for about 28 % more CPU. ⚠️ **With compression on, which Chrome asks for and `workerd` accepts by default, memory runs out before CPU**: ~0.67 MiB per rider against ~0.14–0.29 MiB without, for half the outbound bytes and no measurable CPU — ⚠️ but those are **180-second** runs, and the one compressed room run for an hour settled near **~3.3 MiB** per rider, about five times as much; the steady state for many rooms was not measured, so a compressed 7 GB box holds somewhere between ~2 000 and ~10 000 riders by division. Per-room CPU falls from 1.70 % at one room to 0.43–0.63 % at scale, cause not established | `workerd` 1.20260922.1 in `--cpus`/`--memory`-limited containers inside Docker Desktop's arm64 Linux VM on the M4 Pro, load generator in a second container over the bridge, measured 2026-09-26. ⚠️ **Not a rented VPS and not an Ampere core**, so the percentages do not transfer and the memory figures are the most transferable. ⚠️ **Still no bill**: nothing was deployed to Cloudflare, because no Cloudflare account was set up for the run — so #464's first and third criteria are unmet and its pull request says `Refs #464`. No server ships (D6); nothing is committed but the write-up |
| [0014](spikes/0014-godot-beneath-the-webview.md) | Can Godot render the trainer game's world in a native view beneath the Capacitor WebView, driven from TypeScript with the DOM HUD on top, and what does it cost on the Pixel Tablet against three.js? ([#433](https://github.com/openzigs/onyourleft/issues/433), for [#434](https://github.com/openzigs/onyourleft/issues/434)) | **It can be built, and on the stylised world it is not measurably better.** Godot 4.7.1's Android library (`GodotFragment`, not LibGodot's C API) drew the product's own geometry and placements beneath a transparent WebView from released parts, with no engine patch; the DOM HUD kept its touches, and after two host lines its accessibility tree was exactly the DOM. Both engines held 60 Hz with the same present-interval percentiles (p99 16.76 against 16.79 ms over 20 minutes), the GPU sat near idle under both (242 against 256 MHz), and neither heated the tablet; Godot used about 0.57 of a core less CPU, structurally (20 Hz frames interpolated, against 60 Hz frames built in JS). **Three pre-registered kill conditions trip as written**: K4, not measurably better; K6, +69.6 MiB of APK for arm64 (26.1 MiB compressed), and memory with shadows + MSAA 2×; and K8, nine permissive licences ADR 0015 has not ruled on. **K3, the bridge, is unmeasured as written, which the criterion counts as not a pass**: its share clause needs at least ten minutes, and the late share was recorded only on 5-minute runs (1.76 % of steps over 50 ms, 0.88 % with a geometry window sent a tenth as often); the 20-minute run's median-window p99 was 51.5 ms, which bounds its share at 0.5 % or more | The kill criterion was committed before the first measurement. Pixel Tablet, Android 17, WebView 153, Godot 4.7.1 and 4.7.2 (a patch bump by version string alone), 2026-09-26, with SurfaceFlinger present times, GPU DVFS, thermals, `top` and `meminfo` from both renderers in one APK. ⚠️ **iOS not reached, no live BLE, no power rail, and the realistic world not drawn in Godot.** The code is on the unmerged branch `spike/issue-433-godot-code`, and the pull request says `Refs #433` |
| [0015](spikes/0015-godot-realistic-world.md) | Does Godot pull ahead of three.js on the **realistic** world (ADR 0026), the scene three.js finds hardest on the Pixel Tablet? The second spike of the owner's 2026-09-26 ruling on [#433](https://github.com/openzigs/onyourleft/issues/433), for [#434](https://github.com/openzigs/onyourleft/issues/434) | **On the GPU, yes; four pre-registered kill conditions trip anyway.** Godot 4.7.1 drew the committed CC0 realistic set, loaded through its own importer (nothing re-authored), at 96 % of three.js's triangles, and over the 20-minute pair held 60 Hz with the GPU clocked **30 % lower** (494 against 708 MHz), about 0.7 of a core less CPU and a skin 1.8 °C cooler, so K4 (not measurably better) does **not** trip, unlike on the stylised world in 0014. K3 (1.66 % of steps late against 1 %), K5 (0.19 % of frames over 20 ms against 0.12 %), K6 (APK +91.8 MiB) and K8 (the same unruled licences) trip as written. Memory does not favour Godot: 81 MiB of compressed textures, but the process is 238 MiB larger. ⚠️ How much of the GPU gap is Godot's compressed (ETC2) textures against three.js's decoded RGBA8, rather than the engine, was not isolated | The owner's Pixel Tablet, 2026-09-26, one debug APK holding both renderers; kill criterion committed before measuring (`7497dde`). ⚠️ **One tablet that never throttled**: no slower device and not ADR 0008 D-4's 3 GB floor, where the GPU margin would matter; no iOS. ⚠️ **The Godot rider was not at parity**: it stood in its A-pose at the bicycle's origin, not seated and not holding the bar, in the wrong tint, with one lean for body and bicycle and no contact shadow, and the owner, looking at the tablet on 2026-09-26, found it poor. Parity means porting `bicycle.ts`'s procedural rider and its animation, which was not measured. #459's water shader and the ground's field pattern were not ported either, and the Godot page drew DOM panels and a debug log the three.js control did not. Code and results on `spike/issue-433-godot-realistic-code`, never merged |
| [0016](spikes/0016-live-in-ride-coaching.md) | Should live in-ride coaching exist at all, and what does its round trip to the rider's own computer cost? The owner's 2026-09-28 ruling on [#389](https://github.com/openzigs/onyourleft/issues/389) | **Not yet, and build nothing.** The model leg measured 2 252.6 / 3 192.4 ms p50 / p95 warm and 8 114.1 ms cold for a 4.3 B vision model on an M4 Pro over loopback (HTTP itself 0.2 ms); the tablet's legs are a procedure with empty cells. That model scattered one identical picture's landmarks across half the frame (17 accepted poses of 21 answers) and gave poses for pictures of nobody, which the product's reader accepted. And an in-ride utterance needs [ADR 0033](adr/0033-side-camera-link.md) D-6 amended (a constraint on this path that defers #389, not a refusal) and may conflict with [ADR 0030](adr/0030-what-the-app-may-say-about-a-body.md) R7 as its 2026-09-23 amendment reads condition 5 — though that amendment also keeps D-7's live silence rule unchanged — so two owner rulings come first. Safety analysis, a typed sketch of D-7 and six draft sub-issues are in it, none filed | A MacBook Pro (M4 Pro, 24 GB) on 2026-09-28, with a drawn stand-in picture and two no-rider controls. ⚠️ **No tablet, no phone, no LAN and no photograph.** **0016 rather than 0009** because [#471](https://github.com/openzigs/onyourleft/pull/471), still open, claims 0009 |
| [0017](spikes/0017-voice-chat-for-rooms.md) | How should riders talk to each other in rooms: a Discord bot that makes a voice channel per room, the Discord Social SDK in the app, or WebRTC of our own? The owner's 2026-09-28 request on [#794](https://github.com/openzigs/onyourleft/issues/794) | **Recommends a Discord bot on the instance, over REST with no dependency, and a link in the app.** The instance knows when a room closes, so the channel is deleted then and no gateway connection is needed. A link alone cannot enforce a ban on a rider already in voice, so private rooms use link only (with the channel rotated when a rider is removed) and public rooms need Discord account linking. The Social SDK is rejected: no web build, a revocable non-OSI grant, and Discord gets every rider's voice and identity. Our own WebRTC is deferred: a relayed 20-rider room would need about 12 Mbit/s of the home box's upload at an assumed 32 kbit/s a voice. **The owner chose option A (the bot) on #794 on 2026-09-29** (spike 0018 reads Discord's terms for it); the spike itself is unedited and still says the choice is not recorded, which was true on the day |  Documentation, licences (`npm view`, `gh api`) and this repository, read 2026-09-29 at `12fb177`. ⚠️ **Nothing measured**: the five device questions (V1–V5) are a procedure with empty cells, and the Social SDK Terms answered `403` and were read only through a summary |
| [0018](spikes/0018-discord-terms-for-a-self-hosted-voice-bot.md) | What does a self-hosted operator agree to under Discord's Developer Terms, Developer Policy and Social SDK Terms when running the voice bot the owner chose in [#794](https://github.com/openzigs/onyourleft/issues/794)? ([#873](https://github.com/openzigs/onyourleft/issues/873)) | **Option A can ship, with changes; nothing read forbids the pattern.** The operator is the developer. No Application ID, client ID, secret or token may be in the repository or in any artefact this project distributes (*"developer credentials may not be embedded in open source projects"*); the Terms say nothing about an operator's own configuration. The instance builds the OAuth2 authorise URL because one web build and one APK serve every instance, not because the Terms require it, and the `client_id` reaches the rider's browser in the redirect whatever is done — how that fits with *"treat them as Discord confidential information"* is left open. API Data, which includes the bot token and client secret, must be encrypted at rest, each operator needs a privacy policy covering Discord, and rate limits are a term of the licence. `guilds.join` is allowed with explicit, labelled consent. Whether the Social SDK Terms (with a non-compete clause) reach plain OAuth2 account linking is not settled. **Recommendation, awaiting the owner** (Q1): ship private-room voice first and hold public-room linking for Discord's written answer. Five questions are put to the owner and none is decided. The Social SDK licence grant is quoted first-hand | The three agreements read in full on 2026-09-29 through the help centre's own JSON API, because the HTML pages answer `403` (a Cloudflare challenge); API docs read as Markdown. ⚠️ **Not legal advice**, and Discord's user Terms and Community Guidelines were not read |
| [0019](spikes/0019-online-safety-act-and-dsa-read-for-the-projects-instance.md) | What do the UK Online Safety Act and the EU Digital Services Act ask of the project's own instance before public rooms open? ([#886](https://github.com/openzigs/onyourleft/issues/886), [#887](https://github.com/openzigs/onyourleft/issues/887)) | **The UK Act has no size or commercial threshold, and an 18+ tick box cannot support the conclusion that children cannot access the service** (s.35(2), s.230(4)), so the children's access assessment goes to its second stage. Two duties #886 did not name are in force: the intimate image content report with a 48-hour takedown (s.20A, s.10(3A)) and CSEA reporting to the NCA (s.66). **Whether the DSA reaches a free, non-commercial service run by one individual is not answered by any text read**; if it does, Arts 11–14 and 16–18 have no micro or small exemption and Art. 13 needs a legal representative in a Member State. It decides nothing: the drafts it feeds, in `docs/moderation/`, are pending the owner's approval | Legislation, the Regulation and Ofcom's codes and guidance, read 2026-09-30 (Ofcom and EUR-Lex through a text extractor, because both refuse a plain fetch). ⚠️ **Not legal advice.** The current Ofcom Risk Assessment Guidance, the Children's Access Assessments Guidance and the Record-Keeping Guidance could not be fetched |
| [0020](spikes/0020-fit-from-one-side-camera-patent-rechart.md) | Does adding **fit** (absolute, scale-free sagittal angles from one side camera, owner ruling of 2026-10-03) move the [spike 0006](spikes/0006-camera-bike-fit-patent-read.md) chart of **US 12,499,571**? ([#1056](https://github.com/openzigs/onyourleft/issues/1056)) | **Still outside claims 1, 10 and 17 on (d), (e), (f) and (g)**, and in the US on (h). What the ruling cost is **margin**: D-5's verdict clause was one reason for (g) and is gone, and the standing half (no size, component or direction) is what holds it. A range comparison keeps (g) on the *show the rider and let them decide* side, and a **signed** verdict moves furthest toward selecting. ⚠️ **The pending Canadian member CA 3,183,442 A1 has no Markush group (h) in its claim 1**, which spike 0006 did not record. ⚠️ **Scale-free is not length-free**: a k-scaling test cannot catch a ratio of lengths, so ADR 0045 needs a second, ray-sliding rule for (c), and shipped code (`pose-plausibility.ts`, `side-report.ts`) already computes segment lengths and their proportions. Eight checkable rules (P1–P8) for ADR 0045 | US claims and the CA application's claims re-read first-hand on 2026-10-03. No published continuation was found on Google Patents that day, which is **weak evidence and not clearance**. ⚠️ **Not legal advice and not a freedom-to-operate opinion**, and spike 0006 §5's ten documents are still unread |
| [0022](spikes/0022-re-plans-during-the-ride-patent-chart.md) | Are the three live patent documents nearest [ADR 0048](adr/0048-workouts-that-change-during-the-ride.md)'s agent half, **US 2026/0249137 A1** (Peloton), **US11270598B2** and **US9886871B1** (Pear), read on a re-plan during the ride? The owner's Q11 on [#1233](https://github.com/openzigs/onyourleft/issues/1233) ([#1234](https://github.com/openzigs/onyourleft/issues/1234)) | **Pear: not met.** '598 claims 1, 9 and 19 miss the **routine score** (and the prompts chosen by it), and 9 and 19 also miss environment data; '871 claims 1 and 22 miss **bridging protocols**, calorie, weight-loss or temperature criteria, and **broadcast**. ⚠️ **Peloton: claims 1 and 18, as published, read on the re-plan** (claim 18 on the broad reading of *"options within the workout"*), and claim 1 reads on the heart-rate hold and on shipped code too; claim 11 turns on *Keep the plan*. What grants is unknown. Ten checkable rules (R1–R10), of which **R1, no performance score during a ride**, carries the Pear distance; option H (no history tools for the re-plan) is #1243's to decide | Every independent claim read first-hand on 2026-10-10: Peloton from the USPTO print server (an image PDF, read by eye and checked by OCR), Pear on Google Patents. ⚠️ **Peloton's status could not be read**: Patent Center served an error shell from this machine, Global Dossier 403, the Open Data Portal 401. A preissuance submission window (35 U.S.C. 122(e)) runs to about 2027-02-27 as an engineer reads it. Spike 0021 is claimed by #1057, hence 0022. ⚠️ **Not legal advice and not a freedom-to-operate opinion** |
| [0023](spikes/0023-re-plan-round-trip-loopback-control.md) | How long is an analysis job's round trip, sealed, from the device's send to the decrypted result? The *"measured round-trip time"* the owner required on [#389](https://github.com/openzigs/onyourleft/issues/389) and applied to [ADR 0048](adr/0048-workouts-that-change-during-the-ride.md)'s agent half by Q3 ([#1235](https://github.com/openzigs/onyourleft/issues/1235)) | ⚠️ **The tunnel run #1235 asks for was not made**; this is its **loopback control** and the tool that makes both. Sealed, over loopback, 30 warm runs each: **4 281.6 / 6 154.2 ms p50 / p95** with a 3.1 B model and **13 958.9 / 17 370.0 ms** with a 14.8 B one; the larger model unloaded first took 21.4 to 24.3 s (5 runs). The model call was all of it: sealing and opening cost about 3 ms a job. ⚠️ **The job is the ride write-up, not a re-plan** (none exists), and **no run called a tool**. ⚠️ **The same Mac an hour earlier, busy, took 52.6 / 93.5 s p50 / p95** for the larger model, failed both cold runs, and its model server stopped. So P5's 60 s is met with 42 s or more to spare on an idle machine and missed on a busy one. §7 lists what the run on the owner's instance needs | The MacBook Pro (M4 Pro, 24 GB) that hosts the owner's test instance, on 2026-10-11: `node src/main.ts` at `7b66ce98`, Ollama 0.30.5 on the GPU, the device on the same machine. ⚠️ **No tunnel, no Docker image, no deployed stack, no second machine.** #1243 and #1244 stay blocked. **0023 rather than 0021** because [#1057](https://github.com/openzigs/onyourleft/issues/1057) claims 0021 |
| [0024](spikes/0024-webgpu-renderer-on-the-realistic-world.md) | On the owner's Pixel Tablet, what does three.js's `WebGPURenderer` buy the realistic world (ADR 0026), and what would moving to it cost? The owner's 2026-10-12 ruling on [#1273](https://github.com/openzigs/onyourleft/issues/1273); it also answers [#680](https://github.com/openzigs/onyourleft/issues/680) | **Nothing that was measured, and the pre-registered kill criterion trips.** The shell's WebView 154 hands the page a real Mali adapter (W1 holds), and released three 0.185.1, unpatched, draws all six classes of the committed set on both backends once nine of the product's shaders are rewritten in TSL (W2 holds). Over the 20-minute runs the WebGPU backend held the same 60 Hz with the GPU clocked **1.3 % lower** (785 against 795 MHz; two baseline runs were 0.2 % apart), **the same CPU** (175 % against 174 % of a core) and a skin that ended warmer, so **W3 (not measurably better) trips**. Frames were as steady, but ⚠️ **the first picture reaches the screen about 1.5 s later** than `WebGLRenderer`'s, which the page's own first-frame mark does not see. The WebGL 2 fallback is no regression (W5), and the move costs 105 KiB of gzipped JavaScript and 8 % more graphics memory (W7). Of three optional layers only compute-driven wind was affordable: temporal anti-aliasing took the tablet from 59 to 48 frames a second and ambient occlusion to 40, with the GPU at its top clock step. **A real move** rewrites 14 `onBeforeCompile` patches (482 lines) and 4 `ShaderMaterial`s, meets a synchronous `GameRenderer.create` that `WebGPURenderer` cannot honour, and a browser gate whose pinned Chromium gives it no adapter and would silently test only the fallback | The owner's Pixel Tablet (WebView 154.0.8037.106) on 2026-10-11/12, the Capacitor shell under its own application id beside the app; kill criterion committed and pushed before measuring (`6e377de9`). ⚠️ **One tablet that never throttled**; no iOS. ⚠️ **Not at parity**: #622's air, #629's water and six other patches were not ported, and the stylised world not at all. ⚠️ The Mac figures were taken on a machine other agents were using and decide nothing. **Screenshots are not committed** (owner ruling): the write-up names each file and its SHA-256. Decides nothing: ADR 0026 D-2 stands. Code and results on `spike/issue-1273-webgpu-code` (`2f8ea2a1`), never merged |
| [0025](spikes/0025-side-camera-pictures-through-the-instance.md) | What does sending the side camera's pictures to the rider's instance, sealed, cost in bandwidth and latency at about five a second, against what the side analysis needs? ([#1106](https://github.com/openzigs/onyourleft/issues/1106)) | ⚠️ **The tunnel was not measured, and no model was shown a rider**; this is the loopback run and the tool that makes both. **§8, appended the same day**: four real models were asked about a drawn picture of nobody through a loopback instance. Two local ones took it (6.6 s and 4.7 s at the median on a busy machine, so one a second was offered and about one in five to seven was sent), DeepSeek's `deepseek-flash` took it in 2.0 s on the owner's key (two requests were made where the owner allowed one test), and a text-only local model was refused and read as `model_without_pictures`. Two models that take pictures, sent bytes they could not decode, were wrongly read as taking none, which is fixed. **Five a second is not reachable, and not for bandwidth**: an instance allows a session 120 sealed requests a minute, and 180 of 450 pictures offered every 200 ms were refused `rate_limited`. One a second is: 130 of 130 of the largest pictures answered over 129 s. A sealed picture is **22 KB** on the wire at 8 KiB, **87 KB** at 24 KiB and **175 KB** at 64 KiB, with 0.4 KB back; everything but the model took under 35 ms. The framing check's ten pictures take about 9 s at one a second | `apps/instance/tools/side-picture-round-trip.ts --loopback`, run 2026-10-12 on an Apple M4 Pro against an instance started for the run with a scripted picture model. ⚠️ Pictures of nobody (filler of a set size, and for §8 three drawn shapes); a Node process, not the tablet. The tunnel run is the owner's to arrange (§6, §8.6). Decides nothing: `INSTANCE_POSE_INTERVAL_MILLISECONDS` rests on it |
| [0027](spikes/0027-gamepad-and-keys-in-the-android-shell.md) | Does the Gamepad API work in the Capacitor Android shell, and which keys does a gamepad send the page? ([#1819](https://github.com/openzigs/onyourleft/issues/1819), the gate for Delivery's controller path) | **A standard-mapping Bluetooth pad works in the shell today; a generic pad's d-pad does and its buttons do not.** An Xbox Wireless Controller reported `mapping: 'standard'` and every button pressed arrived at its W3C index, the left stick sweeping axis 0 from -1 to +1. A generic "Twin USB Joystick" reported `mapping: ''`, its d-pad arrived as axes 0 and 1, and none of its nine buttons arrived although the kernel saw all nine; Chromium's source lists only the named button codes, not `KEYCODE_BUTTON_1` to `16`. The tablet's volume keys reached the page as no `keydown`. ⚠️ **Not measured**: the polling cost, a Chrome control, a Bluetooth remote or ring, media keys, the WebView version and the build commit, and **the kill criterion was not committed before measuring**. Decides nothing; route B stays the owner's question | The owner's Pixel Tablet, 2026-10-29, the installed `main` build with a read-only probe injected over DevTools; nothing committed. Follow-ups [#1821](https://github.com/openzigs/onyourleft/issues/1821) and [#1858](https://github.com/openzigs/onyourleft/issues/1858) |
| [0029](spikes/0029-overture-us-building-heights.md) | Overture Maps building heights for US footprints: the licence and attribution, the coverage, a join by OSM way id inside #1557's build, and its cost ([#1787](https://github.com/openzigs/onyourleft/issues/1787), owner ruling D5 of 2026-10-27 on [#1656](https://github.com/openzigs/onyourleft/issues/1656)) | **No kill condition trips, and it is not a go-signal: O1, O2 and O3 are unmeasured.** The join works: 100 % of the sampled Overture records that name an OSM way matched a footprint the Planetiler build emitted. For the US it costs about 9 min and 1.3 GB. Overture adds a height to 38 % of the farm-belt town's OSM footprints, 84 % of the inner suburb's and 74 % of the outer suburb's. The hill town has too few footprints to count, and no sampled OSM footprint carries `height`. The theme is ODbL and free to read, but the Esri waiver and USGS's terms were not read first-hand. Across the US, 86 % of the added heights are Microsoft's machine-learned estimates and 11 % are USGS lidar, which is for the owner to weigh against D6. Decides nothing | This machine, shared, on 2026-10-29: Overture `2026-10-21.0` (buildings OSM cut-off 2026-09-12) read anonymously, Geofabrik extracts of 2026-09-01 and 2026-10-28, and Planetiler 0.10.2 with a throwaway buildings-only profile. Kill criterion committed first. No script, data or place committed |
| [0030](spikes/0030-lap-race-expression-line-and-patent-read.md) | Where is the expression line for a lap race with position-weighted items and bots on a trainer, and do the patents the epic names, or any these searches find, read on it as ADR 0060 proposes it? ([#1896](https://github.com/openzigs/onyourleft/issues/1896), epic [#1894](https://github.com/openzigs/onyourleft/issues/1894)) | **Nothing read is on point for the mode as proposed, and that is not clearance.** US 7,278,913 (computer racers given target ranks) is reported expired on 2025-04-21 by Google Patents, matching its front page's 183-day adjustment; the office record was not read. A bot with a W/kg tier has no target rank. US 11,103,784 (matching held items trigger a repeated stronger effect, active to about 2039-08-21) needs several possession slots, so one held item is outside it by construction. JP 6921193's US counterpart, US 11,071,911, needs a touch whose start position picks between two steering processes; discrete lanes have none. No granted claim on rank-weighted item draws, or on power-ups in an exercise race, was found by eight searches. A circuit bundled in the app keeps two grounds against US 9,174,085 claim 1 in a solo bot race and one, weakened, in a room. The marks and a court summary say what the mode must not resemble. Decides nothing | Google Patents and the USPTO print server's granted PDFs (OCR, five claim pages checked by eye), TSDR for one mark, and the Intellectual Property High Court's English summary, all read on 2026-10-30. Patent Center and the USPTO API could not be read. No claim text beyond short quotes, no game's text or art |
| [0032](spikes/0032-energy-budget-pacing-of-lap-race-bots-patent-read.md) | Does any claim on energy-budget, critical-power or W′ pacing of computer opponents read on [ADR 0061](adr/0061-lap-race-bots-a-course-only-energy-plan-never-another-racer.md)'s course-only plan for lap-race bots, as its D-6 asked? ([#1985](https://github.com/openzigs/onyourleft/issues/1985), epic [#1894](https://github.com/openzigs/onyourleft/issues/1894)) | **Nothing granted that was read reads on the plan, and the search is not finished.** Every granted claim opened needs something the plan forbids (another competitor's behaviour in US 8,360,835, whose 2009 description does pace stamina to the line; the user's motion in the virtual-fitness-partner family; a ranking), something it lacks (a wager, a heart rate in US 11,090,007, a measured person in the Nautilus critical-power family) or is expired (US 5,186,460, a 1993 reserve of energy per contestant). Two published applications come near in words and have no known status (US 2009/0029769 claim 15, a simulated metabolism; US 2010/0062818 claim 1, a competitor workout file), and WO 2023/127578, a live stamina-controlled race-character family, was not read. ADR 0061 D-6 stands as far as it goes; those three browser reads are recommended before #1960's code merges. Out of question: US 12,685,940 on situation-keyed item draws, filed as [#1988](https://github.com/openzigs/onyourleft/issues/1988). Decides nothing | Google Patents (fourteen queries, then HTTP 503 for the day, so seven assignee queries were not run) and the USPTO print server's PDFs (OCR, no page checked by eye), read on 2026-11-01. No office status was read for any document. No claim text beyond short quotes |
| [0034](spikes/0034-controls-for-the-riders-own-music-player.md) | Can the Android shell show play/pause, next and previous for the rider's own music app, and its track title, and what may the web build do? ([#2073](https://github.com/openzigs/onyourleft/issues/2073), epic [#2033](https://github.com/openzigs/onyourleft/issues/2033)) | **Controls yes, with no permission; the title only behind Notification access, which it recommends against.** `AudioManager.dispatchMediaKeyEvent` reaches the session Android routes a headset key to. `getActiveSessions` needs an enabled notification listener, which reads every notification and which Android 13 and later restricts for an APK installed outside a store. `isMusicActive()` counts our own WebView sound and turns false on pause, so the issue's "only when another player is active" would hide the play button after the first pause. The web build can do nothing for another app. Decides nothing | A desk read of Android's reference pages, Play's permissions and Data safety policies and the W3C Media Session API on 2026-11-03. **No device run**: every player's response is a proposed row for #733 |
| [0035](spikes/0035-snapping-a-drawn-route-in-the-browser-with-valhalla-wasm.md) | Can a rider with no instance get a drawn route snapped to roads in the app, by Valhalla compiled to WebAssembly (`valhalla-browser` 0.2.1) over one state's graph we build and host as static files? ([#2009](https://github.com/openzigs/onyourleft/issues/2009), epic [#55](https://github.com/openzigs/onyourleft/issues/55)) | **On the desktop, yes, and the cost is bytes, not compute; the owner's tablet was not measured and is the gate.** A 40 km route is about a third of a second cold, a dragged waypoint re-snaps in under 70 ms up to 40 km, and every route matched native Valhalla on the same graph. A cold 5 km route fetched 8 to 13 MB, a 150 km one most of the 54 MB graph, uncompressible. Seven defaults have to change, among them the decoded-tile budget (the default livelocked a 163 km route), the transport (only `individual-tiles` was reused from the HTTP cache) and `loki.use_connectivity`. A page's CSP does not reach the routing worker. |
| [0036](spikes/0036-design-direction-options.md) | Which of three original design directions (palette in both themes, type scale, corners, elevation and the Home layout) should the redesign build? ([#2035](https://github.com/openzigs/onyourleft/issues/2035), epic [#2030](https://github.com/openzigs/onyourleft/issues/2030)) | **A: Hi-Vis, the owner's choice of 2026-11-03**: graphite neutrals with a fluorescent lime accent (`#aff13c` dark, deep olive `#405e00` light) and the 1.25 type scale with Barlow 600 added. All three options (A, B: Blue Hour, C: Monochrome + Zones) pass every pair `CONTRAST_REQUIREMENTS` declares in both themes. Proposals for later issues: an adjacent-surface floor of 1.15:1 with `MAXIMUM_ELEVATION_STEP` 1.3 (#2038), an adjacent-zone floor of 1.20:1 under each simulated vision (#2039), dark zone colours on the HUD whatever the page theme (#2042), and `accent` split into a fill and a text token (ADR 0063, #2036) | `src/design/contrast.ts` over each palette from a throwaway generator, and Home and HUD screenshots from a prototype on `spike/issue-2035-design-prototype` that is never merged, 2026-11-03. ⚠️ **The tablet was not measured**: the cap-height check assumes 0.1700 mm per CSS px, and A's HUD secondary numeral misses the 4.65 mm floor by 0.008 mm |
| [0038](spikes/0038-built-in-workout-library.md) | What may a built-in workout library take from other products, which open workout corpora are lawfully reusable, and which zone model labels it? ([#2296](https://github.com/openzigs/onyourleft/issues/2296), epic [#2295](https://github.com/openzigs/onyourleft/issues/2295)) | **Author it ourselves from training facts; vendor nothing; keep the zone tables.** Structures are facts; other products' names, descriptions and collections are not. Zwift's library is reserved (ToS §9); TrainerDay licences shared workouts only to its own users and forbids extraction; intervals.icu's API terms do not reach other users' workouts; GoldenCheetah is GPL-2.0 with test files, not a corpus; the two MIT corpora (37 workouts) carry other products' names. `h4l/zwift-workout-file-reference` documents the de facto element set under `MIT OR CC-BY-4.0`, compiled from Zwift's own files, and is posted on #210. Lists the names the library must not use (#2300). Two findings: a heart-rate hold's range is stored in bpm, so a template carries shares of threshold heart rate (#2298); sweet spot 0.88–0.94 is not expressible from `POWER_ZONE_LOWER_FRACTIONS` (#2300). Owner ruled yes to R-1 to R-4 on 2026-11-06 | A desk read on 2026-11-06 of each licence file and terms page, quoted with its URL; GPL source not opened. **Not read first-hand**: intervals.icu's general terms, TrainerRoad's own pages. No lawyer, no trademark register |
| [0040](spikes/0040-open-world-street-graph-from-our-z15-tiles.md) | Can the open-world ride's street graph be built from our own z15 basemap tiles, and how close is it to a Valhalla graph of the same area? ([#2881](https://github.com/openzigs/onyourleft/issues/2881), epic [#2880](https://github.com/openzigs/onyourleft/issues/2880)) | **Recommends the tiles as they are.** Junction recall 98.7 to 100 % and precision 98.8 to 99.3 % at 8 m in a suburb, a town centre and a city centre, no junction lost at a seam in 17 blocks, but only once at-grade crossings and T-snaps are inferred: shared vertices alone find 35.5 to 47.6 %. `oneway`, `access` and `is_link` are in our archive at z15; a roundabout flag and a service subtype are not, and a one-way ring finds 11 of 26 roundabouts. A 3×3 block builds in 15 to 64 ms cold on the desktop. `valhalla-browser` 0.2.1 exposes no traversal | Measured 2026-11-19 on the development Mac against Valhalla 3.8.3 built from one state's extract and its neighbours'; throwaway code, nothing committed. **Not measured**: the tablet, a browser, the same OSM date (the reference is 19 days newer) |
| [0041](spikes/0041-rolling-route-and-a-turning-ride.md) | Can a ride follow a route that is extended ahead of the rider and turns 90° every few hundred metres, with real buildings streamed in as it goes, and what does a turn cost the frame? ([#2882](https://github.com/openzigs/onyourleft/issues/2882), epic [#2880](https://github.com/openzigs/onyourleft/issues/2880)) | **Yes on the desktop, but the planners stall the turn.** Read one z15 tile a block and ask for every block within 700 m of the rider (460 m was enough on the Mac at 40 km/h). With today's planners on the main thread a turn stalls the ride for 0.3 to 2.4 s; `footprintPlans` in a worker took it to 0.13 to 0.28 s, which still dropped 19 to 146 frames over five swaps, so a worker is required and not enough: plan per tile rather than per route, make the land-class mask transferable, and key the per-profile caches and the scenery by place. A junction's grade change can reuse the bounded path at 1 % a second (#2899). The view's swing at a corner costs nothing | `apps/web/tools/rolling-route-spike/`, measured 2026-11-19 in the browser harness on the development Mac (Apple M4 Pro); the spike's code is kept and nothing under `apps/web/src/` imports it. **Not measured**: the tablet (frame time, dropped frames, GPU frequency and graphics memory are owed by the owner) |
| [0042](spikes/0042-dense-city-tiles-over-the-browser-sdk-limit.md) | How does a dense metro get routed in the browser when `valhalla-browser` 0.2.1 refuses any tile over 64 MiB, and does the one-state graph #3136 used open at all? ([#2347](https://github.com/openzigs/onyourleft/issues/2347)) | **The state's graph opens and routes; a dense tile needs a choice.** The state's largest tile is 11,851,056 bytes, 17.7 % of the limit, and the release routed 13, 37 and 62 km pairs in `valhalla-browser` to the native engine's metre; a manifest raised to 64 MiB + 1 fails at start with `DATASET`. The limit is in the loader and in the WebAssembly, so a higher one needs a rebuilt runtime; no newer release exists. Splitting or re-levelling a tile is not possible with this SDK. Of six build-option variants only pedestrian-only ways off moves the largest tile (−26 to −28 %); driveways off saves 2 %. `make-release.ts` now refuses and names any tile over the limit. Decides nothing | Built and measured 2026-11-24 on the development Mac (Apple M4 Pro, Docker at 3.8 GiB) with `build-graph.sh`, and the measurement page in headless Chromium against a local server sending R2's headers. **Not measured**: a dense tile itself, the effect of dropping pedestrian-only ways on bicycle routes, the tablet |
| [0043](spikes/0043-crosswind-and-lateral-position-in-the-draft-model.md) | What does a crosswind do to the shelter in a line, and how could the draft model take a lateral position and a crosswind term with a sourced wake width? ([#3428](https://github.com/openzigs/onyourleft/issues/3428), epic [#3296](https://github.com/openzigs/onyourleft/issues/3296)) | **A wake width is sourced for still air only, and it recommends no new `PHYSICS_VERSION` now.** Spoelstra et al. 2021's fitted lateral shape, read first-hand, gives the shelter behind one rider falling to half at about 0.41 m across; how far a crosswind moves that shelter is a kinematic assumption, because the one crosswind experiment read (Kraemer et al. 2021, 1/32 scale, preliminary) could be read in its running text only. A room-portable model that returns `fieldDraftFactors`' factors bit for bit at zero crosswind is stated as an equation for #3430. With a derived echelon slot on a 5.8 m road, a group ride of 4 to 8 riders overflows into the gutter only above about 45° of yaw. The pull-off side can follow the wind with no physics version. Seven owner questions for #3429 | Papers read 2026-11-28, each row saying how. ⚠️ **No code was written or run.** A bump to 3 would leave every room stored at 2 unopenable under `room-plan.ts` §`planFor`. Records that the group ride's bots ride still air (`group-ride.ts`), read and not run. Two granted US patents read through Google Patents, no claim text reproduced, **not a freedom-to-operate opinion** |
| [0044](spikes/0044-ios-web-view-ble-notifications-with-the-screen-locked.md) | Does JavaScript in the iOS web view keep receiving BLE notifications for two hours with the screen locked? The gate for D-7 and D-9 ([#1753](https://github.com/openzigs/onyourleft/issues/1753), epic [#15](https://github.com/openzigs/onyourleft/issues/15)) | **V1 passed with Low Power Mode off** (2026-11-30): a test iPad on iPadOS 18, locked and unplugged for 7,296 s, delivered 99.9 % of the strap's nominal heart-rate notifications to JavaScript, longest gap 2.2 s, no page reload. The Low Power Mode on run and the Android reference were skipped by owner decision, so T1 was judged on notification count. §6's pre-registered mapping gives **D-7: keep `@capacitor-community/bluetooth-le`; D-9: 17**. The tolerance, pre-registered before the run: a run passes when the iPad's present heart-rate slots, read back through `ActivityStore.getStreamSet`, are at least 98% of a simultaneous foreground recording's, with no iPad-only gap over 10 s and no page reload. V3 is not runnable on the test iPad and is recorded as not measured | Written 2026-11-29; one 2-hour run on 2026-11-30, which the owner ruled enough to close S1. An attempt on 2026-11-29 was inconclusive because the recorder auto-paused a heart-rate-only ride. The measurement build is the unmerged branch `spike/issue-1753-s1-probe` at `df968f403` |
| [0045](spikes/0045-accessorysetupkit-pairing-and-ios-26-bluetooth-relaunch.md) | Can the iOS app pair its sensors through AccessorySetupKit, and does that buy Bluetooth state-restoration relaunch on iOS 26 (TN3115 note 5)? ([#3602](https://github.com/openzigs/onyourleft/issues/3602), epic [#15](https://github.com/openzigs/onyourleft/issues/15), blocks [#1763](https://github.com/openzigs/onyourleft/issues/1763)) | **Not yet, and a control build decides it.** Read literally, TN3115's iOS 26 note qualifies only the force-quit, Control Center and Airplane Mode rows, so iOS ending the app under memory pressure (#1763's case) may relaunch without ASK. A DTS engineer read it that way. On iOS 18+, ASK replaces CoreBluetooth scanning rather than sitting beside it, so adopting it means two pairing paths (ASK on 18+, today's on 17). In the simulator, an empty `NSAccessorySetupBluetoothNames` or `…CompanyIdentifiers` list made the app crash at launch. `AccessorySetupKit` is weak-linked at deployment target 17. A background relaunch is expected to run no JavaScript, because no scene connects. §5 maps each outcome of the device rows to a recommendation, and was written before any device run | Written 2026-12-01 from Apple's pages, the iOS 27.2 SDK headers and the iOS 26.1 simulator. **Rows 1–3 (pairing, hand-off, relaunch) are owed by the owner** on a test iPad on iPadOS 26 or later. The measurement builds are the unmerged branches `spike/issue-3602-ask-probe` at `343b1ab6c` and `spike/issue-3602-ask-probe-control` at `4c59853aa` |
| [0046](spikes/0046-ios-web-view-sweep-capacitor-origin-webcrypto-storage-and-network.md) | Spike S2: what does the iOS web view do on `capacitor://localhost` with origins, WebCrypto, storage, the service worker, WebRTC, the camera and the local network? ([#1760](https://github.com/openzigs/onyourleft/issues/1760), epic [#15](https://github.com/openzigs/onyourleft/issues/15)) | **WebKit gives `capacitor://localhost` a real origin**, in the page and in workers, so the pose fence admits the model and refuses everything else, and the real pose worker ran. X25519, Ed25519 (randomised signatures, which no protocol depends on), AES-GCM and HKDF work; `persist()` is false; there is no `navigator.serviceWorker`. Basemap and terrain range reads answer 206 and the in-browser router routed a leg. The camera-closed web view offers only an mDNS `.local` candidate. The local-network prompt reads `(null)` without `NSLocalNetworkUsageDescription`, and an unanswered prompt fails `CapacitorHttp` at once. Recommends keeping the default `iosScheme`/`hostname` | Measured 2026-12-01 on a test iPad on iPadOS 27 over USB, beside the maintainer's iPadOS 18 runs of 2026-11-27. Rows 6, 7, 8 (camera open), 10 (after the prompt) and 11, and five added rows, are owed by the owner (§6). The measurement build is the unmerged branch `spike/issue-1760-s2-probe` |
| [0050](spikes/0050-unreal-engine-for-the-realistic-world.md) | Could a proof of concept on Unreal Engine use the models we have, look better and hold a higher frame rate, and what would be involved? ([#4617](https://github.com/openzigs/onyourleft/issues/4617), area [#615](https://github.com/openzigs/onyourleft/issues/615)) | **The licence fact changed; the answer is not yet yes.** Epic's EULA of 2026-12-10, which governs Unreal Engine 5.9 and later, no longer carries the *Non-Compatible Licenses* clause [ADR 0008](adr/0008-mobile-client-architecture.md) D-3 quotes: §6 now forbids combining *"in a manner that would … require"* the engine to be licensed on other terms, and §2 leaves the rest of a product *"yours to license as you choose"*. That is the change of terms D-3 says reopens Unreal, for the question only: the AGPL's own §5(c), the owner's ruling against a linking exception and [ADR 0015](adr/0015-dependency-licences.md) D-4 (non-OSI fails everywhere) each still keep it out, and seven questions are listed for a lawyer. The 44 realistic `.glb` files may be reused (CC0-1.0 and CC-BY-4.0) but 11 require KTX2/Basis, which Unreal's importer was not confirmed to read, and the road, ground, buildings, bicycle, grown trees, the rider's pose and every shader have no file at all. On a tablet or an iPad Epic's 5.9 table marks Nanite, Lumen and virtual shadow maps **No** on the mobile renderer. The tablet's display is 60 Hz, and three.js held that in the recorded 20-minute runs of one test route (spikes 0015 and 0024), so no rate above it is on offer; the built-in routes and today's `main` have no such record, and no number is predicted. Recommends recording the changed fact as an ADR 0008 amendment and **not** building a proof of concept yet; sets ten kill conditions in advance in case one is. **The owner's ruling of 2026-12-22** ([on #4617](https://github.com/openzigs/onyourleft/issues/4617#issuecomment-7948059281)): a non-open-source engine is not ruled out in principle, but Unreal is **not pursued** (no proof of concept, no lawyer, no licence accepted), ADR 0008 D-3 and ADR 0015 D-4 stand as written, and the work on looks goes to three.js ([#4618](https://github.com/openzigs/onyourleft/issues/4618)) | **Desk research, 2026-12-22. Nothing built, installed or measured**, no Epic account, no engine download. The EULA was read as bytes from the public repository's `LICENSE.txt` (SHA-256 in the file); Epic's own site answered 403, so that the two texts match is listed as not confirmed. Epic's documentation was read through a fetch tool, and its short quotations were not checked character by character |
| [0052](spikes/0052-slow-frames-on-one-stretch-of-a-town-ride.md) | Why do the tablet's frames over 67 ms cluster on one stretch of a mapped town loop, and which change brought them in? ([#4739](https://github.com/openzigs/onyourleft/issues/4739), epic [#4637](https://github.com/openzigs/onyourleft/issues/4637)) | **The stretch is where houses stand close on both sides of the road, and the soft shade of #4711 is the change a desktop count names; the tablet has not been asked on that stretch.** That 40 m is 14 to 18 % dearer than the road either side in every build, with fewer draw calls and no more triangles, and outside the town centre it is the dearest place of the loop; the buildings are 0.72 ms of 5.97 there and about 0.1 ms either side. The commit that merged #4711 is 4 to 7 % dearer than the commit before it at every place; #4713 added nothing. On the tablet, from the three rides already made, frames of 3 refreshes or more in the 80 m about it went from 11 to 38 and 27, the page logged no long task, and the chip was at its top clock for 50 to 62 % of the frames of the 250 m about it, before the shade as well as after. Not found: why the late frames come 0.30 s apart. Six ways out are costed for the owner; what makes close houses dear is [#4742](https://github.com/openzigs/onyourleft/issues/4742) | Counted on a desktop on 2026-12-23, the product riding the same loop at five commits, the GPU's time for a frame read with a timer query; the tablet figures are read again from #4709's three rides. The script and the raw readings are not committed, so the figures cannot be audited from the repository. **The nine tablet rows that would confirm it are owed by the owner**: validation 0002 Part AH, "#4739's rows" |
| [0053](spikes/0053-what-in-a-street-of-houses-is-dear-to-draw.md) | What in the drawing of houses close beside the road is dear for the graphics chip, and is any of it waste? ([#4742](https://github.com/openzigs/onyourleft/issues/4742), epic [#4637](https://github.com/openzigs/onyourleft/issues/4637)) | **No waste was found that can be taken out without changing a pixel, so no renderer change was made; what covered pixels cost is not settled.** On a made-up street the buildings are 1.13 ms of a 5.19 ms frame; three quarters of that is the mapped buildings' facade program, which draws 16 % of the picture, and inside it the weathering is 0.30 ms, the rooms behind the glass 0.08 ms, and the trims, reveals and overhang shadows about 0.03 ms each. It reads four textures, draws no back face and has no shadow pass. A third of the facade's and of the ground's pixels are covered after they pass the depth test, and the readings disagree on whether the desktop's chip pays for them: by two it does not, by two it does, and then they are about 0.6 ms of the frame, more than all those details together (§5). Drawing the buildings before the ground was tried: 1 to 4 % less GPU time on most streets, a little more on one, and one pixel of one picture in fifteen drawn differently, so it is not made here. Found in passing: the sky's one draw is 0.71 ms of the frame. Both are now [#4750](https://github.com/openzigs/onyourleft/issues/4750)'s question, the order the opaque world is drawn in | Counted on a desktop on 2026-12-23 on the owner's realistic page, one held frame at a time: the GPU's time read with a timer query, parts left out by program, pixels counted with the stencil buffer. Nothing was run on the tablet. The script and the raw readings are not committed, so the figures cannot be audited from the repository. The parts and the facade's terms were read on one street, by day; dusk is 0.6 ms dearer and where that goes was not read. **What giving up each detail on the houses would give back is costed** (§8), and none is given up |

## Hardware validation procedures

A third kind of document, and it is neither of the first two. An ADR decides; a spike measures; a
**validation procedure** is a script somebody follows with hardware in front of them, and its
result tables are **empty until they do**. It lives in `docs/validation/NNNN-kebab-case.md`, the
`ADR00*` rules do not apply, and it is finished only when a dated result is written into it.

They exist because three issues in this repository need bytes that came off a real device and files
a real platform accepted, and no amount of test-writing substitutes. What *can* be prepared in
advance is everything up to the moment somebody gets on a bike — the tool, the files, the order of
the steps — and that is what these are.

| Procedure | What it discharges | State |
|---|---|---|
| [0001](validation/0001-trainer-and-sensors.md) | [#134](https://github.com/openzigs/onyourleft/issues/134) part 2 (frames off a real power meter and a real speed/cadence sensor), [#137](https://github.com/openzigs/onyourleft/issues/137) in full (the FTMS control point against a real trainer), [#138](https://github.com/openzigs/onyourleft/issues/138) in full (encoded files against two real platforms) | **Written 2026-09-09, not run.** Its tooling is built and tested: `apps/web/browser/capture.html` records the traffic, `pnpm --filter @onyourleft/fit run uploads:generate` builds the six upload files |
| [0002](validation/0002-android-shell-and-game.md) | The Android shell and the trainer game on a phone: [#87](https://github.com/openzigs/onyourleft/issues/87)'s device criteria, the Android half of [#85](https://github.com/openzigs/onyourleft/issues/85), and the parts later issues added (frame pacing, simulation mode, the offline cold start, the release of a trainer) | **Written 2026-09-09, partly run** — each part says which session filled it. ⚠️ This row was missing from this table until [#393](https://github.com/openzigs/onyourleft/issues/393) added the one below it |
| [0003](validation/0003-screen-reader-and-assistive-technology.md) | Whether a ride can be completed without sight: TalkBack inside the shell, the live-region announcements ([#394](https://github.com/openzigs/onyourleft/issues/394)–[#399](https://github.com/openzigs/onyourleft/issues/399)), the politeness question, the Bluetooth chooser (not this repository's DOM), what TalkBack costs a frame, and the non-speech sounds with headphones ([#400](https://github.com/openzigs/onyourleft/issues/400)) | **Written 2026-09-21 by [#393](https://github.com/openzigs/onyourleft/issues/393), not run.** Every table is empty; the parts marked *needs a screen-reader user* have no such person in the loop |
| [0004](validation/0004-heart-rate-hold-and-re-plans.md) | [ADR 0048](adr/0048-workouts-that-change-during-the-ride.md) on the owner's trainer and strap: the heart-rate hold's envelope, H1 to H11 ([#1240](https://github.com/openzigs/onyourleft/issues/1240), [#1241](https://github.com/openzigs/onyourleft/issues/1241)), and re-plans during a ride through the tunnel, P1 to P9 ([#1243](https://github.com/openzigs/onyourleft/issues/1243), [#1244](https://github.com/openzigs/onyourleft/issues/1244)) | **Written 2026-10-11 by [#1246](https://github.com/openzigs/onyourleft/issues/1246), not run.** Part A (the hold) can be run. Part B was re-read against the merged code on 2026-10-14 ([#1344](https://github.com/openzigs/onyourleft/issues/1344)) and can be run. B3.2 recorded a known defect (an instance outage ended re-plans for the workout), fixed by [#2104](https://github.com/openzigs/onyourleft/issues/2104) |

⚠️ **0001 reorders #137's five checks, and the reordering is the safety design.** *Disconnect
mid-ERG* runs last, at the lowest target the trainer will hold, with the rider off the bike —
because the honest answer to what a real trainer does then is that nobody knows, and it is the one
step that leaves the machine in an unknown state.

## Decision record index

Numbers are unique, and `scripts/check-repo-rules.sh` rule `ADR001` fails the build if two files ever
share one.

### Written

| ADR | Title | Issue |
|---|---|---|
| [0001](adr/0001-licence.md) | Licensing — AGPL-3.0 app + Apache-2.0 leaf packages | #18 |
| [0002](adr/0002-local-first-architecture.md) | Local-first architecture, one small self-hostable instance, and why not peer-to-peer | #57 |
| [0003](adr/0003-platform-support-matrix.md) | Platform support matrix and permanent platform gaps | #20 |
| [0004](adr/0004-privacy-and-location.md) | Activity privacy and the location-data model | #21 |
| [0005](adr/0005-tech-stack.md) | Technology stack and workspace layout | #22 |
| [0006](adr/0006-fit-codec-licensing.md) | FIT codec licensing — implement from the public protocol documentation | #58 |
| [0007](adr/0007-patent-posture.md) | Patent posture, and the segment-matching design-around | #59 |
| [0008](adr/0008-mobile-client-architecture.md) | Mobile client architecture and rendering stack — Capacitor, gated on a rendering spike | #86 |
| [0009](adr/0009-clean-room-posture.md) | Clean-room posture toward Strava and Zwift | #19 |
| [0010](adr/0010-map-tiles-and-routing.md) | Map tiles, routing and elevation — providers, licences and cost. D-1's *Generation* row (*"We do not generate"*) superseded by [ADR 0062](adr/0062-we-build-our-own-basemap-archive-from-openstreetmap.md), 2026-11-01 | #60 |
| [0011](adr/0011-stream-storage.md) | Activity stream storage — per-channel packed binary in IndexedDB | #27 |
| [0012](adr/0012-data-licence.md) | The data licence — when a stored segment inherits ODbL, and the shape chosen so it does not | #64 |
| [0013](adr/0013-adr-amendments.md) | Amending an accepted ADR — a dated, append-only `## Amendments` section | #147 |
| [0014](adr/0014-portable-identity.md) | Portable identity — an Ed25519 device keypair and signed, content-addressed activity records | #61 |
| [0015](adr/0015-dependency-licences.md) | Dependency licences — two closures, and a ruling on the six that were deferred | #24 |
| [0016](adr/0016-unlicense.md) | `Unlicense` — the first licence the fail-closed gate stopped, ruled on rather than waived | #87 |
| [0017](adr/0017-workout-file-format.md) | A workout file format of this project's own, and why not the de facto one | #202 |
| [0018](adr/0018-native-client-platform.md) | One client on more platforms — Capacitor for iOS, and no desktop client yet | #15 |
| [0019](adr/0019-signed-records-in-an-export.md) | How a signed activity record travels in an export — its own file beside the ride | #221 |
| [0020](adr/0020-display-units.md) | One display-unit switch, stored on the athlete — metric or imperial, and nothing below the formatting boundary knows | #238 |
| [0021](adr/0021-racing-another-riders-ghost.md) | Racing another rider's ghost — what spike 0005 changes, what it does not, and the one decision that is the owner's. ⚠️ It **does not** supersede or relax [ADR 0007](adr/0007-patent-posture.md) D4; D-7 is the question put to the owner | #330 |
| [0022](adr/0022-game-scenery-model-pack.md) | One CC0 model pack for the game's scenery, and what #240's procedural premise buys. ⚠️ **D-1 and D-2 are superseded by [0026](adr/0026-realistic-game-world.md)**, recorded by an appended amendment; its `Status` still reads *Accepted* because ADR 0013 D-2 does not let an amendment change it | #340 |
| [0023](adr/0023-cc-by-assets-and-attribution.md) | CC-BY is admitted for committed assets, and the attribution lives in the app | #357 |
| [0024](adr/0024-offline-and-caching-posture.md) | A hand-written service worker, the whole asset graph precached, and an update a rider asks for | #403 |
| [0025](adr/0025-app-store-additional-permission.md) | An AGPL §7 additional permission for the App Store and Google Play, adopted while there is one copyright holder | #432 |
| [0026](adr/0026-realistic-game-world.md) | The trainer game's world goes realistic — what is drawn changes, the engine and the placement do not. Supersedes ADR 0022 D-1, D-2 and D-7's means; narrows ADR 0024 D-2 to the stylised world | #431 |
| [0027](adr/0027-a-tab-left-behind-by-another-tabs-update.md) | A tab another tab's update took over is told so, and reloads only when the rider asks — the state ADR 0024 D-3 has no name for | #483 |
| [0028](adr/0028-racing-fairness.md) | How a race is fair — one physics for everyone, a room that re-simulates and wins, declared weight, no drafting in the first cut, and the six questions the owner has now answered. ⚠️ **Amended 2026-09-22** ([#488](https://github.com/openzigs/onyourleft/issues/488)): categories are **deferred rather than shipped**, so a reader who remembers W/kg bands in the first cut or five questions still open is reading the old file | #465 |
| [0029](adr/0029-camera-imagery-as-a-data-class.md) | Camera imagery is its own data class — discarded after analysis by default, stripped of metadata at capture, and Cloudflare Tunnel rejected by name because it terminates TLS | #378 |
| [0030](adr/0030-what-the-app-may-say-about-a-body.md) | What this app may say about a rider's body — a normative claim-shape table, no absolute joint angle ever, nothing in the frontal plane, and a silence rule for a live coach | #379 |
| [0031](adr/0031-model-licences-and-the-hosted-model-hole.md) | Model licences — committed weights are already covered by `ASSET001`–`ASSET007`, a hosted model is in no closure at all, and the bring-your-own-key path works because this client names no vendor | #380 |
| [0032](adr/0032-external-data-for-the-game-world.md) | **No external data source for the trainer game's world** — every candidate in #248's table ruled on, and the terrain beside the road stays synthesised from the route's own elevations. ⚠️ **Not a gap in this list**: 0029, 0030 and 0031 are live reservations held by the camera-decision work ([#378](https://github.com/openzigs/onyourleft/issues/378)–[#381](https://github.com/openzigs/onyourleft/issues/381)) in a parallel pull request, and a written ADR cannot be renumbered. Also carries [#376](https://github.com/openzigs/onyourleft/issues/376)'s street-level-imagery ruling rather than sending it to a second ADR | #248 |
| [0033](adr/0033-side-camera-link.md) | **The side-camera link**: the tablet drives a tripod phone over a WebRTC data channel with host candidates only, **signalled by two QR codes, with no server**. This is conditional on [#532](https://github.com/openzigs/onyourleft/issues/532), with an encrypted Android socket as the decided fallback. No picture is kept on either device, and cross-session differences are allowed only when the framing check passes. Supersedes, narrowly, ADR 0002 F's *"never in the browser"*, ADR 0029 D-6's WebRTC row, ADR 0029 D-2's per-ride keep on this path, and ADR 0030 D-3's *"same session"* sentence | #527 |
| [0034](adr/0034-lucide-icons.md) | **Icons come from Lucide**: `lucide-react` pinned exactly, named imports from the package root only (a lint rule refuses `lucide-react/dynamic`, `DynamicIcon` and every subpath, and the build fails when it carries more Lucide icon modules than the source imports), an icon is decoration beside a visible word, and **no other runtime UI dependency is admitted by it** | #673 |
| [0035](adr/0035-model-written-ride-write-ups.md) | **A ride write-up written by the rider's own model**: free text, riding position included, outside ADR 0030's vocabularies **for model text only**. The owner accepts the medical-device risk spike 0008 sets out; a runtime screen built from `no-absolute-angles`' matchers withholds a write-up whole, after one rewrite; never a picture, nothing reaches a trainer. Supersedes, narrowly, ADR 0030 D-2, D-3 as a rule of wording and D-8's one-vocabulary-file bullet, and ADR 0033 D-6's *"discarded when the report is made"*. Carries the owner-approved framing, policy and hosted-consent wording | #796 |
| [0036](adr/0036-a-self-hostable-instance-server-now.md) | **A full, self-hostable instance server now**: owner decision D6 is lifted on the owner's ruling of 2026-09-28, the server is `apps/instance`, and the device stays canonical — four invariants, the first held by `no-network.test.ts`. Names every place D6 was load-bearing and who changes it, lifts ADR 0028 D-0's last block, and puts the AGPL-3.0 §13 offer at `GET /source` | #762 |
| [0037](adr/0037-instance-runtime-hosting-and-transport.md) | **The instance's runtime, hosting, database and transport**: Node 24 on the box, a portable core with a self-host and a Durable Object adapter, WebSocket with compression off by default, ingest 2 Hz and fan-out 1 Hz, SQLite through Kysely on `node:sqlite`, a tested `down` for every migration, and the owner's home machine behind a Cloudflare Tunnel first. Discharges ADR 0005 F's and J's deferrals | #763 |
| [0038](adr/0038-drafting-in-the-first-multiplayer-release.md) | **Drafting in the first multiplayer release**: a caller-supplied multiplier on `C_D·A` from Blocken et al. 2018's paceline figures, piecewise-linear and transcendental-free, with two constants declared unsourced. Supersedes ADR 0028 D-5 only, answers its four reasons, and records the owner's patent-risk decision as a decision, not a finding | #764 |
| [0039](adr/0039-racing-another-riders-ghost-on-consent.md) | **Racing another rider's ghost, on that rider's consent**: ADR 0021 D-7's Option B, on the owner's decision alone. Supersedes ADR 0007 D4's first ❌ and ADR 0021 D-1 and nothing else; ADR 0007 D5 step 1 is **not** met and the ADR says so. ADR 0021 D-4 and D-5 now bind, and no ghost enters a live room | #765 |
| [0040](adr/0040-a-history-index-on-the-riders-instance.md) | **A searchable index of the rider's history on their own instance, for the AI analysis**: an index and never a store of record (every row derived from a synced source, so ADR 0036 D-3 holds), scoped to one athlete, brute-force cosine over an ordinary SQLite table with `sqlite-vec` 0.1.9 the named fallback, embeddings by a local model at a local address only (`nomic-embed-text` v1.5 the owner's default, a narrow supersession of ADR 0031 D-4 and ADR 0035 D-3), a separate history step budgeted in characters, and masked history on the hosted path. **Subject to the owner's confirmation** | #834 |
| [0041](adr/0041-motion-for-menu-animation.md) | **Motion animates the menus**: `motion` admitted under ADR 0034 D-5 for this and nothing else, lazily loaded through `LazyMotion`, on menu routes only and never during a ride or while immersive, `MotionConfig reducedMotion="user"` beside the stylesheet's reduced-motion blocks, and every duration and easing from `tokens.ts` §`MOTION_FOR_SCRIPT`. Installed by #945, not by the issue that wrote it | #936 |
| [0042](adr/0042-tailwind-and-radix-over-the-tokens.md) | **Tailwind CSS v4 and Radix Primitives, over the tokens**: Tailwind's theme cleared and rebuilt from `tokens.ts` as `var(--oyl-…)`, every utility `tw:`-prefixed, unlayered and after `theme.css`, no preflight; a gate that compiles what the source writes and fails anything that is not a token; Radix one primitive at a time for behaviour only, never in the entry chunk; the audit reads an open `aria-modal` dialog as the page | #950 |
| [0043](adr/0043-ofl-display-typeface.md) | **The SIL Open Font License 1.1, for a bundled display face — and the face is Barlow**: `ASSET004` admits `OFL-1.1` for a font file under `apps/` only (not `packages/`, not a dependency, not `OFL-1.1-RFN`); the copyright notice and the licence travel in each WOFF2's `name` table, on Credits and in the third-party notices' Part 5; the face is committed as WOFF2 subsets made by a pinned fontTools (`fonts:subset`) and served from the app's own origin, never a CDN. Barlow at 700 and 800, chosen over Barlow Condensed, Saira, Archivo, Exo 2 and Rajdhani on figures, `tnum` and size (#991) |
| [0044](adr/0044-side-camera-live-view-and-snapshot.md) | **Accepted, recorded by ADR 0052 D-5 on 2026-10-16** (its own Status line still reads Proposed, which an amendment cannot change). **A live view and a pressed snapshot on the side-camera path**, superseding ADR 0033 D-6 on the owner's rulings of 2026-10-03: the picture with the pose outline, during setup and during the ride (remembering the rider's last choice on the device), clear of every ride-time control, standing notice and the leaning rider; one still per press of *Save snapshot*, tied to its ride (a departure from ADR 0033 D-3's join rule for snapshots only), in `cameraFrames` with its outline as numbers, owner-scoped, exported, erased and deleted with its ride; a snapshot may be taken during setup and joins the next ride saved, or is discarded; the section on a ride's page is closed by default; never on a list, a thumbnail or a notification, and in the Android app the window is `FLAG_SECURE` while a picture is shown. The owner answered the draft's seven questions on 2026-10-04 and none remain. The transport (still frames or a video track) is left to spike 0021, with each outcome's consequences decided | #1058 |
| [0045](adr/0045-fit-from-one-side-camera.md) | **Fit from one side camera**: four rough-estimate sagittal angles (knee at bottom dead centre, hip at top dead centre, elbow, and trunk against the phone's own reported gravity, blocked until an accepted ADR adds the tilt message to ADR 0033 D-3's list), scale-free and length-free by checkable rules P1–P8 from spike 0020, shown only in the Fit check section of a saved ride's page with R8's caveat in each sentence; ADR 0030 D-3 superseded for those four on that surface, D-5 for its product boundary (no verdict; no equipment in anything the app writes, and since the owner's ruling of 2026-10-04 equipment and position advice allowed in a model's write-up only, which puts '571's element (g) in play there and leaves the claims outside on (d), (e), (f) and (h)), D-4 and D-6 kept; `no-absolute-angles` narrowed to one wording module by exact path, never deleted; not offered until a sufficient picture rate is measured (#1112 measured 0.3 a second); the FDA condition-6 risk accepted by the owner, framed. **Approved by the owner on 2026-10-04** | #1059 |
| [0046](adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) | **AI analysis runs only on the rider's instance, as a tool-calling agent** — **Accepted 2026-10-07**, with every question it asked answered by the owner that day. Carries the owner's rulings of 2026-10-04 verbatim: a write-up runs on the instance and nowhere else (superseding ADR 0036 D-3(a) for analysis and D-3(d)'s endpoint clause), the model chooses read-only, one-athlete tools inside step, time and token budgets (superseding ADR 0035 D-7 on the instance), results stream over SSE and are screened on the instance and again on the device, the core moves to an Apache-2.0 `@onyourleft/analysis` with the owner's consent as sole copyright holder, the Vercel AI SDK on the instance only behind a guard that makes any gateway call throw, a shared or a bring-your-own key, other riders' analysis off by default, masking data synced and masking run on the instance, and no phone models, ever. The rulings of 2026-10-07 add: the device builds and sends the ride's input; the operator is the athlete whose device holds `OYL_INSTANCE_OWNER_KEY`, and their switch gates both key modes; a hosted job needs the rider's own consent naming the endpoint; the operator secret is an environment variable; job rows are kept 7 days; and application-layer end-to-end encryption (#1179), until which a pasted key is accepted only on the home network (a private LAN address, never an overlay) or through the operator command, and the masking sync (#1101) and the job stream (#1095) do not ship. It appended an amendment, dated 2026-10-07, to each of ADR 0029, 0031, 0033, 0035, 0036, 0037 and 0040 | #1093 |
| [0047](adr/0047-end-to-end-encryption-between-the-app-and-its-instance.md) | **End-to-end encryption between the app and its instance** — **Accepted 2026-10-08**, for the owner's Q11 ruling of 2026-10-07: HPKE (RFC 9180) with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-128-GCM in `base` mode, assembled once in `packages/domain` over a six-member WebCrypto port and gated by RFC 9180 Appendix A.1's vectors, with no new dependency; replies sealed with keys derived from the request's context and an instance-chosen nonce (as RFC 9458 does), so no device encryption key; an Ed25519 instance identity key the device pins from an out-of-band card (the operator command, a linked device's screen, an invite) and an X25519 encryption key it signs and rotates every 30 days, in statements re-signed daily and valid 48 hours, both wrapped by the operator secret in SQLite; a device signature inside every sealed request, one `POST /v1/sealed` endpoint, a durable 10-minute replay record; a mailed recovery token that reaches only the app, never an `https:` link; phase 1 the pasted key, masking data, analysis jobs, hosted consent, the account export, every route that adds, recovers or removes a device key, every moderator route, the sync routes and history search, with a review on each device of an account that predates it, and a notice on every other device of each account-security change another key makes; a revoke that never takes the rider's recovery codes or established address, a new address added beside the established one (held 7 days) and an established one cleared only with a step-up, every removal voiding the mailed tokens and link codes that could still redeem what it removed, a full reset of both behind a recovery-code or mailed-token step-up, and a table of every account-security route against five attackers; phase 2 the rest of the account routes. Camera pictures stay off the tunnel. Eight questions for the owner, all ruled on 2026-10-08 as recommended | #1179 |
| [0048](adr/0048-workouts-that-change-during-the-ride.md) | **Workouts that change during the ride — a heart-rate hold on the device, and re-plans an instance agent may only propose** — **Accepted 2026-10-09**, on the owner's rulings on #1233 that day. Two loops: a deterministic heart-rate hold inside the workout player, which stays the one writer of targets, with the owner's envelope (ceiling 0.85 × own threshold power, 90 s settling, 5 s updates, +5 W / −10 W, 15 W a minute up, 15 s silence fallback), shipped first with no instance; and an optional re-plan job on the instance that proposes one move from a closed list, which a pure device validator accepts or refuses and applies at the next block boundary, with *Keep the plan*. The stall rescue, `releaseTrainer` and Stop always win. A hosted model only on the rider's own key. ADR 0017 (format version 2), ADR 0030 (wording rules) and ADR 0046 (D-7 for the re-plan job; D-9's Share mode withdrawn) each gained an appended amendment. |
| [0049](adr/0049-open-asset-sources-for-the-realistic-world.md) | **More open asset sources for the realistic world, and what "AI-generated" means** — **Accepted 2026-10-11**, on the owner's ruling on #1275. Supersedes ADR 0026 D-4's source **list** and keeps its rule that the list is the boundary: D-10 is the list whole. Admits EZ-Tree's output (trees generated from committed version, seed and parameters), The Base Mesh per file, Blender Studio's Human Base Meshes as a bake source, and MakeHuman community cyclist poses per asset; keeps the cyclist motion capture set as a reference with none of its data committed; admits no further texture host and no downloaded bicycle. D-2 defines AI-generated as the output of a trained generative model. **Adds no asset** | #1275 |
| [0050](adr/0050-side-camera-pictures-to-the-riders-instance-sealed.md) | **Side-camera pictures may go to the rider's instance, sealed, to be looked at by a model there** — **Accepted 2026-10-12**, on the owner's decisions on #1106 that day. A picture travels inside the sealed transport or is not sent, and the route answers `sealed_required` on every instance, a keyless one included; it is never stored on the instance; the model is the local one the operator names for pictures or a hosted one on the rider's OWN key, never the operator's; two consents, each off by default, the hosted one naming the service, with the wording the owner approved; stripped on the device and checked twice more; at most one a second, which an instance's allowance of 120 sealed requests a minute sets. Says what Cloudflare can still see. Supersedes, for that one payload on that one path, ADR 0029 D-6's rejection of the tunnel and D-7's *"on a press"*, ADR 0047 D-14 Q4 and D-12, and ADR 0046 D-1's *"pictures do not leave the room"* and D-14(d)'s closing paragraph; D-10 says what stays of each. Records four real models asked about a drawn picture, and that the tunnel run is owed | #1106 |
| [0051](adr/0051-live-race-standings.md) | **Live race standings: every racer listed with the room's time gap and live W/kg** — **Accepted 2026-10-14**, on the owner's ruling on #1347. A race lists its field in the room's order, each line the rider's public name, the time gap to the reader that the ROOM computed from its own positions, and their live W/kg, never watts; a group ride has no list (ADR 0028 D-7.2). Protocol version 2 (`name` and `standings`, race only). On a tablet a panel at the end edge, clear of the rider; on a phone visually hidden; never a live region. Supersedes ADR 0028 D-7.7 and, for live racers only, ADR 0007 D4's second ❌; spike 0005 §5 Question B is unanswered and its risk accepted by the owner, and joins #1234's counsel questions | #1347 |
| [0052](adr/0052-the-phones-tilt-on-the-side-camera-link-and-adr-0044-accepted.md) | **The phone's tilt on the side-camera link, and ADR 0044 accepted** — **Accepted 2026-10-16**, on the owner's rulings of 2026-10-03 (the phone sends its own tilt) and 2026-10-04 (*"One small ADR for both"*). Widens ADR 0033 D-3's phone-to-tablet list by one message: the gravity direction projected into the picture's axes, rounded to three places, keyed by the picture's sequence number, on `control`, at most one per picture and only while filming, and nothing else; a malformed one ends the pairing as `broken`; it goes no further than the tablet. Records ADR 0044's acceptance (an amendment cannot change a Status line) and so discharges ADR 0045 D-0 item 4 and its trunk precondition. Builds nothing; #1064 adds the message | #1122 |
| [0053](adr/0053-the-fit-lap-mark-a-developer-field-of-our-own.md) | **The FIT lap mark: a developer field of this client's own, as a permanent format** — **Accepted 2026-10-21**, on the owner's ruling of that day on #1520. Application UUID `05caf269-eaf0-4c85-bfae-12fe9e66d973`, field 0, `oyl_lap_kind`, `uint8` on every lap: 0 outside every lap, 1 a whole lap, 2 a part lap. A ride with no laps exports byte-identical with no declaration; import finds the mark by application id, and a declared but broken mark lists no laps and raises `BROKEN_FIT_LAP_MARK`. Readable for good, even if #1471 adds FIT's own lap fields. No Garmin profile, SDK or GPL/AGPL number. Relates to ADR 0006 and does not amend it | #1320 |
| [0054](adr/0054-towns-from-real-map-data.md) | **Towns from real map data** — **Accepted 2026-10-21**, on the owner's ruling of that day on #1533 and the answers to its D-8 on #1538. Supersedes ADR 0032 D-1 in part: the route's corridor (at most 300 m either side) is read **when a route is chosen or saved, never during a ride**, from the configured basemap archive only (Protomaps v4.15.2: `buildings`, `landuse`, `roads`, `water`; no `pois`, `places`, names, addresses or OSM ids), by one module outside `game/` with one `fetch`. The records live in their own owner-scoped **ODbL** store, the successor to ADR 0012 its D-3.2 requires, that never leaves the device; frames drawn from it carry "© OpenStreetMap contributors". No data (outside the US, offline, tiles off, inside a privacy zone) is today's procedural world, unchanged. A building needs a footprint or built-up land use, never on forest, wood, water or park; the structure cap (36) rises only after #1523, to a measured number. The owner answered D-8 on 2026-10-21: US only, `height` alone for now (#1557 later), a corner credit line. Amended 2026-10-24: that `height` carries `building:levels` as `max(levels,1)×3+2`, which `storeysFor` reads (#1629). Amended 2026-11-01 (#1788): from #1789's decoder, building footprints also carry the twelve fields #1557's own archive writes on z15 buildings (building type, levels, roof levels, roof shape, orientation and direction, wall and roof colour as palette indices, wall and roof material, start year, landmark flag), whitelisted or clamped again at read and `null` from Protomaps' build; D-3.1 to D-3.6 unchanged | #1538 |
| [0055](adr/0055-place-kinds-and-ranks-from-the-corridor-never-a-name.md) | **Place kinds and ranks from the corridor tiles already read, never a name** — **Accepted 2026-10-25** on #1631, on the owner's ruling (a) of 2026-10-24 on #1628. Supersedes ADR 0054 D-2.2 in part: the `places` layer is read for `kind` (`locality`, `neighbourhood`, `macrohood`), `kind_detail` (`city`, `town`, `village`, `hamlet`, `suburb`, `quarter`), `population_rank` (0–18) and position only, from the z15 tiles the corridor read already fetches — no extra request, no lower-zoom tile. Names, `wikidata`, `population` and the id are never decoded. Held in `worldCorridors` as a fifth record kind (`CORRIDOR_READER_VERSION` 3); used only as a prior in `urban-class.ts` that lifts a borderline `town` window to `city-centre` near a `city` (rank 9+) or `suburb` point; never shown. A z15 sample of three downtowns and two suburbs found a city or suburb point in every corridor. Amended 2026-11-01 (#1788): D-6.1's sentence of records gains ADR 0054's twelve building fields; D-1 to D-8 unchanged | #1631 |
| [0056](adr/0056-the-demos-shipped-map-under-odbl.md) | **The demo's shipped map, under ODbL 1.0** — **Accepted 2026-10-25** on #1644, on the owner's rulings of 2026-10-24 on #1643. Supersedes ADR 0054 D-1 item 2's reason and D-3.5's consequence, in part, for the demo build only: each preset route's decoded corridor records (no OSM id, name or address), with the route's line and elevation from a GPX the owner supplies (only lat, lon and ele kept; ends trimmed; `CC0-1.0` proposed), are baked into a file in the demo's gitignored output, never committed, and offered under ODbL 1.0 with §4.2's notices and §4.3's example notice. §4.6 a: the file beside the demo and as a GitHub release asset. "© OpenStreetMap contributors" in the demo frame and every exported video frame drawn from it; CI bakes only the synthetic fixture. The on-device `worldCorridors` store keeps D-3.5 unchanged. ADR 0032 untouched: no elevation source is added. Amended 2026-11-01 (#1788): the bundle's records are `packedCorridorFeatures`, so it publishes the place points (since #1632) and, from #1789, ADR 0054's twelve building fields, under ODbL 1.0 and covered by D-4's §4.6 a offering; D-5, D-8 and D-9 unchanged | #1644 |
| [0057](adr/0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md) | **Store fees the publisher pays are outside ADR 0036 D-7** — **Accepted 2026-11-26** as written, on the owner's ruling of that day on #3330 (D-3's list and the `CLAUDE.md` §1 qualifier), on the owner's D-2 and D-1 rulings of 2026-10-27 on #15. D-1: a fee the publisher's organisation account pays a store to publish the app (Apple's 99 USD a year, Play's US$25 once) is not a paid service under D-7. D-2: no rider-facing, recording or self-hosting path may take a paid service as a prerequisite. D-3: not permitted: a paid service a rider or self-hoster must buy, a paid build service as the only way to build (an unsigned simulator build needs no Apple account), sponsorware or paid plugins, and any other fee called a store fee. D-4: `CLAUDE.md` §1 points here. Supersedes nothing | #1748 |
| [0058](adr/0058-on-ios-the-camera-screens-detect-screen-capture-and-blank-the-picture.md) | **On iOS the camera screens detect screen capture and blank the picture** — **Accepted 2026-11-26** on the owner's ruling of that day on #3316, every recommendation taken, on the owner's D-11 ruling of 2026-10-27 on #15. The iOS counterpart of ADR 0044 D-12, which names Android and is not superseded. D-1: the same four camera screens, and only the picture blanks. D-2: blank while the window scene's `sceneCaptureState` is `active` (`unspecified` counts as captured), read when the first picture shows and observed through `registerForTraitChanges`, never the deprecated `UIScreen.isCaptured`. D-3: a screenshot cannot be prevented, nor the frames before the blank. D-4: `secure-window-port.ts` cannot carry "captured now" as it stands and gains `watchCapture`, `false` on Android and in a browser, through `secure-window.ts` alone. D-5: the consent's screenshot sentence is chosen per shell, with the iOS words the owner approved (Q2). D-6 (Q1 yes): while a hold is taken, a native cover on `sceneWillResignActive(_:)` hides the picture from the app-switcher snapshot, and the iOS sentence says so. Q3 yes: nothing is done on a screenshot. Supersedes nothing | #1752 |
| [0059](adr/0059-delivery-a-parcel-round-game-mode.md) | **Delivery, a parcel-round game mode** — **Accepted 2026-10-28** (D-6: points only), on the owner's rulings DL1, DL4, DL5, DL6, DL6b and DL11 of 2026-10-27 on the epic #1803. D-1: the mode's own name, art, sounds, words and layouts; parcels to doorsteps and porches; no newspapers, no "subscriber" word, no reward for damage; no arcade game named. D-2: no game event changes what the trainer is sent or when; Delivery's code may not reach the five `TRAINER_COMMAND_SEAM` modules, `game/trainer-port.ts` or `game/gradient.ts` (#1807); the crash penalty in phase 0 is points only, because a virtual slow-down would change the time each grade is written. D-3: realistic towns first, and Delivery's own village draw-call ceiling, applied only while it runs, with `REALISTIC_VILLAGE_DRAW_CALLS` frozen at 50 and the number left to #1815. D-4: targets from the drawn mapped houses by a seeded pick; no target and no seed is stored, exported, synced or logged, since a stored seed and a stored route recompute the houses; counts only persist. D-5: the #1432 touch lock has no exempt throw zone. Supersedes nothing | #1804 |
| [0060](adr/0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) | **The lap race** — **Accepted 2026-10-30**, on the owner's ruling of that day on #1930, with every D-14 recommendation as written, for the epic #1894. D-1: the mode's own name, items, art, sounds, words and circuits; nothing of any kart series or any trainer app's power-ups; no other game named. D-2: no item, hit, lap, overtake, finish or bot action changes what the trainer is sent or when; the mode may not reach `TRAINER_COMMAND_SEAM`, a writer the #1807 rule finds, `trainer-port.ts`, `gradient.ts` or `ride/trainer.ts` (#1898). D-3 (option A): the grade is read and the ride recorded at `effortDistance` only; items move a separate `raceOffset` clamped to ±B, **B = 10 m**; riders are drawn and ranked at the sum; ADR 0059 D-2.4 unchanged. D-4: a rider whose effort distance leads by more than 2B finishes ahead under any item sequence; no item changes grade, mass, `C_D·A`, drafting or power. D-5: items act on the offset, the drawn lane and the held item; drafting reads effort distance; clients send inputs; one item held. D-6: a room lane read by item hits only is outside ADR 0038 D-3.4. D-7: bots are #92 bots, never a recorded ride; solo races need no instance. D-8: no bots in rooms. D-9: no rubber-banding (spike 0030). D-10: own draw-call ceiling, 50 and Delivery's 53 unchanged; stylised world first. D-11: the rider's own loop; a bundled circuit for solo bot races only. D-12: no team result; ADR 0051 standings. D-13: no touch-lock exemption. Supersedes nothing | #1895 |
| [0061](adr/0061-lap-race-bots-a-course-only-energy-plan-never-another-racer.md) | **Lap-race bots: a course-only energy plan** — **Accepted 2026-11-01** on the owner's [ruling of that day](https://github.com/openzigs/onyourleft/pull/1984#issuecomment-6557317199) on #1984 (Q1 accept; Q2 (a) surge up to a named ceiling, never over 7 W/kg, −20 % floor kept; Q3 confirm; Q4/Q5 a short patent spike, #1985, before the code merges, and a pointer entry on ADR 0060), after the ruling on #1977 that the plan be a new ADR rather than an amendment to ADR 0060. D-1: a lap-race bot's power is a function of its tier, the road, the distance it has left and its own energy budget, never of any other racer. D-2: the plan reads the course and the bot's own `effortDistance` and spent W′-style budget; the sprint can start up to B early or late against the drawn line. D-3: never another racer, the bot's rank, its `raceOffset` or drawn distance, or the race's lap counter. D-4: rests on solo races having no drafting (ADR 0060 D-8, D-5.3). D-5: ADR 0060 D-2, D-5.2, D-7.1 and D-8 unchanged; D-4.3 read as a rule about catch-up. D-6: spike 0030 not re-run. D-7: five owner questions, all answered as proposed; bots may leave #92's +10 %/−20 % band on the ceiling side only. Supersedes ADR 0060 D-9.2's reason clause only; D-9.1, D-9.3 and D-14 Q4 stand | #1960 |
| [0062](adr/0062-we-build-our-own-basemap-archive-from-openstreetmap.md) | **We build our own basemap archive from OpenStreetMap** — **Accepted 2026-11-01**, on the owner's [ruling of that day](https://github.com/openzigs/onyourleft/pull/1991#issuecomment-6562146716) on #1991 and the rulings of 2026-10-31 on #1557. Supersedes ADR 0010 D-1's *Generation* row only (*"We do not generate. Copy Protomaps' published daily build"*). D-1: built on the owner's Mac by `apps/web/tools/basemap/build.sh` (upstream's `protomaps/basemaps` profile at a pinned commit, plus the `BuildingTags` patch), from a dated Geofabrik extract clipped to the region's `.poly`, with a build record. D-2: uploaded under a new dated name to the project's own bucket beside the old one; no archive is deleted or renamed while a build in use names it. D-3: the default moves only on the owner's word, after a tablet check and a `basemap:compare` coverage check. D-4: ODbL 1.0 Produced Work, the WorldCover credit (CC BY 4.0) in the app, a `NOTICE.txt` beside the archives. D-5: no paid service (ADR 0036 D-7); the cost is the existing R2 hosting, and any rise goes to the owner first. D-6: ADR 0010 D-2, D-3 and D-6 stand | #1557 |
| [0063](adr/0063-the-design-system-direction-hi-vis.md) | **The design system direction, Hi-Vis** — **Accepted 2026-11-04**, on the owner's [choice of direction A](https://github.com/openzigs/onyourleft/issues/2035#issuecomment-6619125271) on #2035 and the rulings of that day on #2030 and #2032. D-1: graphite neutrals and a lime accent from high-visibility cycling clothing, both themes, every declared pair passing, and `accent` split into a fill and a text token. D-2: dark first; ride and HUD screens dark whatever the page theme, superseding the light pin from the review of #744. D-3: elevation a colour step, 1.15:1 between adjacent levels, `MAXIMUM_ELEVATION_STEP` 1.3, no card outline. D-4: zones grey, blue, green, yellow, orange, red, purple, always numbered and named, 1.20:1 between neighbours under simulated colour-vision deficiency. D-5: Barlow 600 added (extends ADR 0043 D-6), tabular numerals, a 27.4 px cap floor for the primary ride numeral. D-6: no new runtime UI dependency; the splash is `@capacitor/splash-screen` 8.0.2. D-7: the 200 ms cap stays. D-8: menu music on by default after the first tap, never on a ride route. D-9: how a reviewer checks ADR 0009 L1 | #2036 |
| [0064](adr/0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md) | **Built-in lap-race circuits** — **Accepted 2026-11-06**, on the owner's [ruling of that day](https://github.com/openzigs/onyourleft/pull/2297#issuecomment-6700261818) on #2297 (Q0 accept; Q1 (a) lines on our basemap's streets; Q2 (a) line and heights only; Q3 (a) USGS 3DEP; Q4 ODbL 1.0; Q5 yes, circuits kept out of the owner's home area), after the ruling of that day on #2293 (built-in circuits for solo bot races only, confirming ADR 0060 D-14 Q6). Supersedes, for the circuit files only, ADR 0032 D-1 item 2 (nothing derived from an external source committed) and ADR 0012 D-4 (§4.6 not the plan); ADR 0056 unchanged. D-2: per circuit one JSON file, the closed line and its heights, no corridor, no OSM id or name; the realistic world reads the corridor per ride as for any route. D-3: ODbL 1.0 whatever the Substantial guideline says, licence and §4.3 notice inside and beside. D-4: §4.6 a, the files themselves; the build carries its own compliance. D-5: the credit in the picker, on the credits screen, and for the whole of a ride on a circuit. D-6: committed at one path with ODbL admitted there only, a digest, a fixture circuit for drawn tests. D-7: line drawn on our own archive's streets; heights from USGS 3DEP (Q3 (a)), not Copernicus. D-8: solo bot races only, never a room's course, never copied into the rider's records, no instance. D-9: public places, no coordinate or place name in public text. D-11: six owner questions, Q0 to Q5 all answered as recommended; D-9.1 keeps every circuit out of, and away from, the owner's home area | #2293 |
| [0066](adr/0066-the-bot-pacer-and-the-riders-own-ghost-give-a-draft-in-a-solo-ride.md) | **The bot pacer and the rider's own ghost give a draft in a solo ride, and take none** — **Accepted 2026-11-10** for what the owner's [ruling of 2026-11-09](https://github.com/openzigs/onyourleft/issues/2421#issuecomment-6755764419) on #2421 answers (they give a draft; the patent-risk acceptance extended; "Your best" and segments mark a drafted ride; a device setting turns it off); the author's recommendations are Proposed until confirmed (its D-9). ADR 0038 D-3's model from odometer distances, unchanged; lap-race bots and the cross-rider ghost stay undrafted; no draft term reaches the trainer. Supersedes the first sentence of ADR 0038 D-5's "Out" bullet for those two only | #2424 |
| [0067](adr/0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md) | **Lap-race bots race with a strategy that reads the race** — **Accepted 2026-11-11**, on the owner's [ruling of 2026-11-10](https://github.com/openzigs/onyourleft/issues/2455#issuecomment-6782129845) on #2455 (*"There can't be a rule on racing strategy"*; the patent check set aside) and the owner's [ruling of 2026-11-11](https://github.com/openzigs/onyourleft/pull/2476#issuecomment-6803711920) on its D-8: (b) for R-3, the rest as recommended. D-0: a bot may read its rank, the gaps, other racers and the rider. D-1: capacity (CP, W′, peak) fixed at the start, strategy only spends it, no capacity change by rank; ADR 0061 D-8.1 restated as W′ balance in `[0, W′]`. D-2: the discrete differential W′ balance replaces the banking reserve (#2458). D-3: every racer in a solo lap race drafts on effort distance, the rider included, ADR 0066 D-6's switch reaching it; a draft reaches the trainer only as riding harder does; `lap-race-cannot-reach-trainer.test.ts` unchanged, `lap-race-wiring.test.tsx` restated in #2461 only as D-3.6 says. D-4: the bot tests replaced, by name. D-5: no bots in rooms; room-portable arithmetic. D-7: a seeded skill error. Supersedes ADR 0060 D-9, ADR 0061 D-1 to D-4, D-6, D-8.1, D-8.5 and D-8.6, ADR 0066 D-1.5, D-2, D-4 (lap-race clause) and D-6's last bullet, and ADR 0038 D-5's "Out" bullet (the last two groups because the owner chose D-3 (b)); the owner accepted the patent risk of lap-race drafting (D-3.8, R-7) and the narrowing of ADR 0060 D-2.1's "or when" (R-8) | #2457 |
| [0068](adr/0068-a-delivery-round-holds-the-realistic-worlds-floor.md) | **A Delivery round holds the realistic world's floor** — **Accepted 2026-11-12**, on the owner's [ruling of that day](https://github.com/openzigs/onyourleft/pull/2530#issuecomment-6828858146) on #2530 (*"Delivery holds the realistic world for the whole round"*). D-1: while a round runs, the realistic ladder holds its floor rung instead of stepping to the stylised world; within realism it steps and climbs as before, and an ordinary ride and a ride whose round is over leave as before (`quality.ts` §`nextWorldQuality`). D-2: the hold has no bound. Supersedes ADR 0026 D-3's step out of realism, only while a round runs; ADR 0026 gained one dated `## Amendments` entry pointing here | #2513 |
| [0069](adr/0069-the-instances-own-admin-pages-and-a-tls-only-admin-channel.md) | **The instance's own admin pages: a browser sign-in for the owner and a TLS-only admin channel** — **Proposed 2026-11-15**, on the owner's rulings of that day on #2601, #2639 and #2646; Accepted only on the owner's approval on its pull request. D-1: a WebAuthn passkey enrolled with a one-time code from `operator admin-code`; the code alone reads and enrols, and every change needs a fresh passkey assertion. D-2: TLS only; the pages reach the routes a route marks `admin: 'read'` or `'change'` in-process as the owner, `sealed: 'only'` unchanged for HTTP; no hosted key and no instance card through the tunnel; off by default. D-3: what the edge sees and can do. D-4: cookie, CSRF, CSP, step-up, rate limits. D-5: a loopback-only listener. D-6: WebAuthn verified by hand against WebCrypto. D-7: Operate's wording to an Apache-2.0 package, relicensed with the owner's agreement. D-9: approvals on the Accounts page. Supersedes in part the 2026-11-14 ruling on #2601 and ADR 0047 D-7's Operate row, D-7's two phase-1 moderator rows, D-8 and D-11; ADR 0047 gained one dated `## Amendments` entry pointing here | #2640 |
| [0070](adr/0070-houses-on-inferred-built-up-land-in-a-suburb-mapped-only-by-its-streets.md) | **Houses on inferred built-up land: a suburb mapped only by its streets** — **Accepted 2026-11-17** by the owner on #2694 (proposed 2026-11-15), on the owner's ruling of 2026-11-15 on #2684. D-1: a covered cell with no land use mapped (or only Protomaps' own `other`), within 60 m of a `residential`, `living_street` or `service` street, where the `residential` and `living_street` streets in the 560 m square about it come to 45 street metres a hectare or more and the cues combined (joins, farmland, footprints, places) read a suburb, is `built-up` in the land-class mask. D-2.1: its lots are sparser, 50 % of plots against mapped land's 80 %. D-2: every reader treats it as mapped built-up land (lots, no field boundaries, no trees). D-3: D-5.2 and the structure cap unchanged. D-5: measured on six public suburbs and six rural roads through our own archive. Supersedes ADR 0054 D-5.1 in part and D-5.3's countryside rule; ADR 0054 gained one dated `## Amendments` entry pointing here | #2684 |
| [0071](adr/0071-model-chosen-lap-race-bot-tactics-during-a-ride.md) | **Model-chosen lap-race bot tactics during a ride** — **Proposed 2026-11-16**, on the owner's ruling of that day on the epic #2706; Accepted only on the owner's approval on its pull request. D-1: an opt-in "AI bots" option for a solo lap race; the model picks each bot's move and nothing else, and a rider with no instance or no consent rides today's seeded race to the bit. D-2: lap-race bots only, never the pacer, which waits for #1234's counsel opinion and a superseding ADR. D-3: a closed-list schema with no power field, no tools, no coordinate or name in the input, no model text shown; every move ridden through the seeded rules and capped by `spendableWatts`. D-4: bots are pure functions of the seed, the decision log (with each answer's arrival race time) and a stored bot-code version, stored on the device. D-5: the instance's local model only, the rider's consent naming the endpoint before the first model race, withdrawable; the other-riders switch applies. D-6: write-ups wait while a model race runs; one model race per instance. D-7: seeded tactics on any late, invalid or missing answer. D-8: ADR 0060 D-2.1 and D-2.2 and ADR 0067 D-3.6 unchanged and tested in model mode. Supersedes in part ADR 0067 D-6.2 and ADR 0046 D-7 and D-9; ADR 0046 and ADR 0067 each gained one dated `## Amendments` entry pointing here | #2707 |
| [0072](adr/0072-a-model-directs-the-bot-pacer-during-a-ride.md) | **A model directs the bot pacer during a ride** — **Accepted 2026-11-16** by the owner on #2723 (proposed the same day), on the owner's ruling of that day (*"We are fine with the patent. Put it in."*); Accepted only on the owner's approval on its pull request. D-1: an opt-in AI-pacer switch beside the pacer, solo rides only, under ADR 0071's consent asked at this choice too; a rider with no instance or no consent rides #92's pacer to the bit. D-2: the model picks a plan (`rolling`, `even`, `climber`) and an intent (`hold`, `lift`, `ease`), held inside #92's 80 % to 110 % envelope and ridden through `advanceBot`. D-3: no power field, no number, no tools, no coordinate or name in the input. D-4: one screened line of feedback, 80 characters, no digits, no markup, no metric trademark, no medical wording, shown 8 s and spoken only with announcements on. D-5: the pacer is a pure function of the route, its plan and the decision log, stored with the ride as `RideFacts.pacerModel`. D-6: no pacer decision reaches a trainer write; the pacer gives a draft only as riding harder does, tested in model mode. D-7: #92's rule on any miss. D-8: ADR 0071's route, slot and hold. D-9: a risk decision, not an opinion. Supersedes, for an AI-pacer ride, #92 criterion 6, ADR 0066 D-1.1's second half, ADR 0071 D-2 and D-1.1's "one place", and ADR 0046 D-7; ADR 0066, ADR 0071 and ADR 0046 each gained one dated `## Amendments` entry pointing here | #2712 |
| [0073](adr/0073-ai-bots-race-with-strategy-freedom-inside-the-bodys-limits.md) | **AI bots race with strategy freedom inside the body's limits** — **Proposed 2026-11-16**, on the owner's ruling of that day (*"The bo[t]s should have more flexibility with strategy"*); the owner approves it before #2710 merges. For a model race only. D-2 keeps the body's limits: the target power capped by `spendableWatts` at the peak and at CP once exhausted, W′ as today, an exhausted bot keeping its seeded choice, no power field, no tools, no model output at the trainer. D-3 lifts the strategy rules: the W′ floor on `attack` and `chase`, the flyer's last two laps and W′ share, the attack's longest hold, `follow` and `chase` of the racer directly ahead only (any racer, the rider included, by bridging or marking), and the fixed launch (the misread line still what a bot reads). D-4: every seeded rule still applies with no decision in force. D-5: racing styles dealt from the seed, the rider's state in the input, no attack gate, W′ and its cost stated plainly. D-6: a log replays under the rules it was recorded under. Supersedes in part ADR 0071 D-3.6; ADR 0071 gained one dated `## Amendments` entry pointing here | #2720 |
| [0074](adr/0074-a-sprint-instinct-behind-the-models-moves.md) | **A sprint instinct behind the model's moves** — **Accepted 2026-11-16**, on the owner's ruling on #2724 (*"I agree with your recommndations"*, sic). For a model race only, superseding ADR 0073 D-3.5 in part. D-1: a bot the model has not sent on its kick by the time it reads itself inside its launch distance rides its own seeded kick. D-2: a kick within its launch and the largest misread of the line holds to the line whatever the model names (the author's choice). D-3: the model may still name `kick` anywhere. D-4: the body's limits unchanged. D-5: bot-code version 3, `ADR_0074_MOVE_STRATEGY`. | #2710 |
| [0075](adr/0075-the-ride-controls-fade-slower-than-the-menus-motion-cap.md) | **The ride controls fade slower than the menus' motion cap** — **Proposed 2026-11-17**, on the owner's report of that day from the tablet on #2600 (*"Not a fade just a pop"*); the owner approves it with #2600's screenshots and tablet check. D-1: `--oyl-motion-hud-fade-out` (800 ms) and `--oyl-motion-hud-fade-in` (250 ms), the only durations above the 200 ms cap; D-2: read only under `.oyl-hud[data-oyl-controls…]`, which `theme.a11y.test.ts` holds; D-3: the fade first, then the actions panel's clip closes over `--oyl-motion-medium`; D-4: none of it under reduced motion or `update: slow`. Supersedes in part ADR 0041 D-3 and D-5 and ADR 0063 D-7, for that fade only |
| [0076](adr/0076-ai-bots-race-with-bodies-that-fit-their-style-and-a-spread-of-strength.md) | **AI bots race with bodies that fit their style and a spread of strength** — **Proposed 2026-11-17**, on the owner's ruling of that day on #2759 (*"The agent on the pc making the choices has to be realistic in nature to how riders would go"*); the owner approves it on #2759's pull request. For a model race only. D-1: a seeded race unchanged. D-2: each bot a mass and a strength from the seed, ±12 %, the field's mean CP in W/kg held to the tier; bounds and 7 W/kg read at the bot's own strength and mass. D-3: each racing style brings legs and a body that fit it. D-4: four strength words per bot in the model's input. D-5: an effort never softens an attack, chase, flyer or kick. D-6: prompt `tactics-5`. D-7: bot-code version 4. Supersedes in part ADR 0071 D-1.3, ADR 0073 D-2.5 and D-5.1, and ADR 0067 D-1.3; each gained one dated `## Amendments` entry pointing here | #2759 |
| [0077](adr/0077-the-ai-pacers-line-may-name-a-cadence-or-power-target.md) | **The AI pacer's line may name a cadence or power target** — **Accepted 2026-11-17** by the owner (*"Yes"* to *"allow cadence and power numbers only"*, on #2762). Supersedes in part ADR 0072 D-4.2 and R-4's *"no digits"*. D-1: a number passes `pacerSayProblem` only with `rpm`, `watt(s)`, `W` or `W/kg` straight after it, at 30–150 rpm, 30–2 000 W or 0.5–10 W/kg; every other digit still voids the answer. D-2: the prompt is `pacer-3`. D-3: an older device voids a figure line and keeps the decision in force | Accepted |
| [0078](adr/0078-a-floor-under-the-ai-pacers-intent.md) | **A floor under the AI pacer's intent** — **Proposed 2026-11-17** for the owner's answer (R-1), on #2777. Supersedes in part ADR 0072 D-2's *"nothing else"* and D-5.1's *"reads no rider state directly"*. D-1: with the rider more than 2 s ahead for 10 s, the model's `ease` is ridden as `hold`, never `lift`, on the device (`flooredDirection`). D-2: the log records the direction ridden, so replay and `MODEL_PACER_CODE_VERSION` are unchanged | Proposed |
| [0079](adr/0079-remote-access-without-a-domain-and-no-lan-only-http.md) | **Remote access without a domain: the owner's tailnet by default, a domain optional, and no LAN-only `http://`** — **Accepted 2026-11-18** by the owner on #2806, on the owner's ruling of 2026-10-27 on #15 (*"self-hosting never need[s] a paid service"*) and the lane note of 2026-11-18 on #2790. D-1 (Maintainer decision): a domain is a paid service under ADR 0036 D-7, so no setup path may need one, and the home compose file's `tunnel` becomes a profile; a free account is not a paid service. D-2 (Maintainer decision): the default is the owner's tailnet, `tailscale serve` at `https://<machine>.<tailnet>.ts.net`, Funnel off, every rider device on the tailnet; TLS ends on the node; SSE and WebSocket through it unverified, measured first by #2805. D-3: Funnel opt-in, and the public listener answers `/admin` with 404 while its remote-path setting is `funnel` (the loopback admin listener and its card are untouched). D-4: the Cloudflare named tunnel stays for an owner with a domain, and #2791 stands as that option. D-5: a Quick Tunnel, Headscale as a supported path and a local CA rejected. D-6 (Maintainer decision): LAN-only `http://` refused, for sealed routes too; `address.ts` and `no-network.test.ts` unchanged; a LAN-only household uses the tailnet. D-7: mDNS discovery not filed. D-8: one origin per instance; a path change is a re-pairing. D-9: no path is a pin source. D-10: six questions for the owner. Supersedes nothing | #2790 |
| [0080](adr/0080-first-run-setup-and-owner-claim-on-the-loopback-listener.md) | **First-run setup and the owner's claim, on the loopback listener** — **Proposed 2026-11-17**, on the owner's ruling of that day on the epic #2779 (*"Start phase 1 of easy setup"*); Accepted only on the owner's approval on its pull request. D-1: `/setup` on the loopback listener only (`http://localhost:8788`), `not_found` through the tunnel always and on loopback once setup is done. D-2: a setup code with ADR 0069 D-1's shape, minted at each start and by `operator setup-code`, written to `secrets/setup-code`, and never printed (standard output says where). D-3: the owner claims from the app by redeeming a single-use claim code from the loopback QR on a sealed, sessionless route; `OYL_INSTANCE_OWNER_KEY` wins when set; registration is refused on an unclaimed instance with no athlete; `operator owner-claim reset`. D-4: the secrets are generated into `./secrets`, never the data volume, with a loopback-only emergency kit. D-5: a six-digit comparison code on both screens before the claim completes. D-6: which settings move to the database (the registration mode) and which stay in `.env` (the backup folders, which are bind mounts). D-7: the wizard's three states and what a setup session may change. D-9: seven questions for the owner, the epic's questions 1 and 2 recorded as Maintainer decisions. Supersedes in part ADR 0069 D-5 and D-1, ADR 0046 D-9 Q9 and the 2026-11-14 ruling on #2601 about the registration mode |
| [0081](adr/0081-ai-bots-asked-one-at-a-time-from-a-menu-and-sit-in-is-no-opinion.md) | **The AI bots are asked about one at a time, from a menu the device makes, and the model's `sit-in` is no opinion** — **Proposed 2026-11-18**, on the owner's ruling of that day on #2836 (*"yes fold these in"*); **Accepted 2026-11-19** on the owner's answers to its D-8, all as recommended (D-9). Supersedes in part, for a model race, ADR 0071 D-3, D-4.4 and D-7, ADR 0073 D-3, D-4 and D-5, ADR 0074 D-1 and D-2, and ADR 0076 D-11. D-1: a model `sit-in` writes nothing, so the bot's seeded tactics decide (`ADR_0081_MOVE_STRATEGY`), and a model that only says `sit-in` rides the seeded race to the bit. D-2: one call a bot, round the field, a second apart at most, picking from two to four moves the device offers with cue words; a decision holds 10 s for the bot it names; 90 calls a minute at the instance. D-3: a reason word from a closed list, first. D-4: the prompt `tactics-8`. D-5: the device's record says who each bot is, what each call offered and who chose each move, and the instance logs one line of figures a call. Bot-code version 7 | Accepted |
| [0082](adr/0082-the-ai-pacer-paces-the-terrain-with-the-rider-on-its-wheel.md) | **The AI pacer paces the terrain with the rider on its wheel** — **Accepted 2026-11-18** by the owner (*"Yes to pacer rule"*, on #2802). Supersedes in part ADR 0072 D-2, beside ADR 0078. D-1: with the rider level or in the draft, the device rides `ease` in the last 300 m before a climb (3 % for 200 m) and `lift` on a descent and for 200 m over a climb's top (`riddenDirection`); the plan is the model's. D-2: ADR 0078's floor is applied last and wins. D-3: a line that contradicts the intent ridden is not shown. D-4: the log records the direction ridden, so replay and `MODEL_PACER_CODE_VERSION` are unchanged | Accepted |
| [0083](adr/0083-the-device-decides-the-ai-pacers-intent-and-the-model-writes-the-line.md) | **The device decides the AI pacer's intent, and the model writes the line** — **Accepted 2026-11-19** on the owner's answers to D-9 (its D-10, on #2864); proposed 2026-11-18 on the owner's ruling of that day on #2835. Supersedes in part ADR 0072 D-2, D-3, D-4.2, D-5 and D-7, ADR 0078 D-1 and D-2, and ADR 0082 D-1.5, D-2, D-3 and D-4. D-1: one device rule (`pacerRuleDecision`): a stopped rider, then ADR 0082's terrain rule, then the gap, with a response that grows in a straight line from 2 s to 10 s up to the whole of #92's envelope (20 % to wait, 10 % to chase), never an ease with the rider ahead, and no plan chosen. D-2: the model is told the intent and why and answers `{"say"}` only; a failed, late or void answer costs a line, never the pacing; a repeat or a line against the intent is hidden; `pacer-6`. D-3: the first 60 s are ramped linearly from 80 %. D-4: the app warms the model from the ride menu, with the pacer's own prefix and no slot. D-5: the log says where the rider was, the rule that set the intent and what became of the line, and `MODEL_PACER_CODE_VERSION` is 2 | Accepted |
| [0084](adr/0084-a-scan-of-the-instances-code-is-agreed-to-in-place-by-a-narrower-agreement.md) | **A scan of the instance's code is agreed to in place, by a narrower agreement** — **Accepted 2026-11-19** by the owner (*"Yes, short agreement"*, *"Superseding ADR"*, *"Approve"*, on #2863). Supersedes in part ADR 0033 D-4 and ADR 0029 D-5, for a scan of the instance's code only. D-1: *Scan a code* asks in place in two sentences, *Use the camera* / *Not now*. D-2: the agreement admits a scan and nothing else and never sets `consent.local`. D-3: no picture is taken, kept, sent or analysed; the "Camera on" sign shows. D-4: the Camera screen's notice after such a scan. D-5: the second agreement and #377's one consent flow. The side camera's pairing scans keep ADR 0029's consent | Accepted |
| [0085](adr/0085-ggbotnets-psx-style-cars-for-the-realistic-worlds-cars.md) | **GGBotNet's PSX Style Cars for the realistic world's cars** — **Accepted 2026-11-19** on the owner's rulings on #2847 (*"PSX Style Cars (Recommended)"*, 2026-11-18; *"Saloon, hatchback, station wagon (Recommended)"*, 2026-11-19). Supersedes in part ADR 0049 D-10's In table, which gains one row. D-1: the pack admitted, `CC0-1.0`, from an archive the owner placed; the stylised world untouched. D-2: three bodies at the pack's own proportions, 4.4 m, 4.2 m and 4.4 m long, inside the parked car's footprint but for their mirrors. D-3: one atlas and one call, the paint per texel. D-4: 203 263 triangles on the Delivery village frame, under 205 000. D-5: what is not taken. D-6: three points for the owner |
| [0086](adr/0086-the-setup-wizard-recommends-one-ai-model.md) | **The setup wizard recommends one AI model** — **Proposed 2026-11-19**, on the owner's ruling of that day on #2869 (*"Yes, one recommended model (Recommended)"*). D-1: `qwen3:8b` (Apache-2.0, tools, 5.2 GB, in Ollama's library, read 2026-11-19); the owner's `gemma4:12b` does not fit an 8 GB card. D-2: named on the wizard's AI step only. D-3: one press, above the typed field. D-4: a model already there that fits is offered first, with no download. Supersedes in part ADR 0046's 2026-11-14 entry, point 8, and ADR 0031 D-4 condition 2, for that step only | Proposed |
| [0087](adr/0087-the-open-world-rides-ground-and-grade-come-from-real-heights.md) | **The open-world ride's ground and grade come from real heights, and a junction choice is final 100 m before the junction** — **Accepted 2026-11-20** by the owner on #2948, every recommendation taken; Proposed 2026-11-19, on the owner's ruling Q7 of that day on the epic #2880 (*"Yes, real heights (Recommended)"*). For open-world rides only. D-2: #2013's Mapterhorn extract, z12, read on ADR 0090's grid. D-3: a height tile is untrusted, with its bytes, pixels, time and heights bounded. D-6: the grade sent reads the road 80 m ahead, so a choice is final 100 m before a junction; a U-turn, a dead end or a late tile is walked at 1 % a second. D-7: with no heights the grade walks to 0 %. Supersedes in part ADR 0032 D-3 and D-1's Mapterhorn row, and ADR 0054 D-1's two rows that keep them | Accepted |
| [0088](adr/0088-junction-choice-is-a-discrete-press-that-cannot-reach-the-trainer.md) | **Junction choice in an open-world ride is a discrete press, apart from lane steering, that cannot reach the trainer** — **Accepted 2026-11-20** by the owner on #2953, every recommendation taken and tappable on-screen turn controls added (D-3.1); Proposed 2026-11-19, on the owner's rulings of that day on the epic #2880 and on #2883 (the patent read skipped under the no-patent-limit rulings; trainer safety unchanged). D-1: a prompt 250 m before a junction; left, straight or right by a discrete press; the smallest turn by default; final 100 m before the junction (ADR 0087 D-6); a U-turn action; a dead end turns the rider round. D-2: a lane press never takes a turn. D-3: the arrows and Page keys, pad face buttons, OpenBikeControl navigation ids and the screen; tappable left, straight and right symbols at the prompt for a rider with no controller, each tap a discrete press; the touch lock stays whole, the symbols showing the choice but taking no tap. D-4: no continuous or lean-to-turn steering. D-5: `open-world-cannot-reach-trainer.test.ts` through `cannot-reach-trainer-testing.ts`, and a behavioural ride with byte-identical grades. Supersedes nothing; beside ADR 0060 D-6.3 | Accepted |
| [0089](adr/0089-the-chase-camera-follows-the-rolling-route-in-an-open-world-ride.md) | **In an open-world ride the fixed chase camera follows the rolling route, through a junction turn and a U-turn, and never enters a building** — **Accepted 2026-11-20** by the owner on #2956, every recommendation taken; Proposed 2026-11-19, on the owner's rulings of that day on the epic #2880. D-1: the same `camera.ts` and `scene.ts` on the rolling route; no free-look. D-2: through a 90° junction turn, C-1 yaw at most 90°/s (60°/s reduced motion), C-2 target on the road, C-3 rider within 0.2 of the middle, C-4 the target's step changes by under 0.25 m from one frame to the next, C-5 the eye never inside a building's volume (pulled in toward the rider ahead of the wall over a 1 s horizon, past 1.5 m if it must; never raised), C-6 a choice never moves the camera (ADR 0087's 100 m lock). D-3: a U-turn and a dead end as a turnaround. Supersedes in part ADR 0008 D-5's *"over terrain generated from the imported route"*, for open-world rides only | Accepted |
| [0090](adr/0090-the-open-world-ride-streams-its-map-in-fixed-grid-blocks.md) | **The open-world ride streams its map in fixed-grid blocks while it rides, keeps what it rode on the device, and reads inside the rider's own privacy zone** — **Accepted 2026-11-20** by the owner on #2942, every recommendation taken (Q4's R-8 on the condition that the delay holds only the request, never the ride); Proposed 2026-11-19, on the owner's rulings of that day on the epic #2880 (Q1 *"I would like stream as you ride."*, Q2 *"Yes, device-only (Recommended)"*, Q6 *"Anywhere in the US (Recommended)"*). For open-world rides only. D-2: a block is one z14 tile; the 3 × 3 round the rider's block is held, so two positions in one block send the same requests. D-3: through `corridor-source.ts`'s one `fetch`. D-4: the tile host sees the path block by block, stated plainly. D-5: eight rules, each a test, R-8 a random delay of up to 30 s on each crossing's background request that never pauses the ride. D-6: a ridden-block cache under ADR 0054 D-3, never leaving the device. D-7: tiles off rides only what is cached. Supersedes in part ADR 0054 D-2.3, D-2.4, D-4, D-6.2's range-to-zone tests and D-6.3, and extends D-3 | Accepted |
| [0091](adr/0091-the-open-world-street-graph-is-built-from-our-z15-tiles.md) | **The open-world ride's street graph is built from our z15 basemap tiles, to follow streets and never to plan a route** — **Accepted 2026-11-20** by the owner on #2951 (Q3 against the recommendation: a turn against a one-way street is allowed); Proposed 2026-11-19, on the owner's ruling Q3 of that day on the epic #2880 (*"Allow, prove in a spike (Recommended)"*), resting on spike 0040. D-1: the tiles as they are; no road-graph field in our build, no Valhalla tiles. D-2: reads `oneway`, `access` and `is_link` beside `kind`, `kind_detail`, bridge and tunnel; never a name. D-3: motorways never in it; bridge and tunnel crossings never junctions; no-access and service ways never offered. D-4: junctions found geometrically. D-5: `oneway` read but both directions offered; a roundabout is a ring of ordinary junctions. D-6: it plans no route, and #2009's ruling stands for routing. Extends ADR 0054 D-2.2 for open-world rides only | Accepted |
| [0092](adr/0092-the-ai-pacers-start-rides-from-the-riders-own-effort-below-the-envelope.md) | **The AI pacer's start rides from the rider's own effort, below the envelope if the rider is** — **Accepted 2026-11-20** on the owner's ruling 1 of that day on #2864 (*"starts alongside the rider at the rider's speed and builds to its target over about 30 s"*). Supersedes in part ADR 0072 D-2.2 and ADR 0083 D-3.1 and D-7, for the first 30 s of a directed ride only. D-1: the ramp begins at the rider's W/kg over the pacer's, held to 0 and 110 % (`pacerStartFrom`), decided every second and logged as `startFrom`. D-2: 30 s, linear in power; below 80 % only inside it, never above 110 % inside it. D-4 (the owner's second ruling of that day): past the ramp a surge alone may reach 115 %, for at most 15 s; the plan and the chase stay capped at 110 %. |
| [0093](adr/0093-the-side-camera-pairs-with-one-scan-remembers-the-pair-and-may-meet-through-the-instance.md) | **The side camera pairs with one scan, remembers the pair, and may meet through the rider's instance** — **Accepted 2026-11-22** by the owner on #3018, its nine questions answered as recommended (#3010). D-1: the Android tablet listens on the LAN while its code shows, and the phone sends its WebRTC answer back sealed, so one scan; two scans stay for the browser. D-2: a remembered pairing key on both devices, found again by DNS-SD, with Forget on each and no export. D-3: through the instance when both are signed in as the same athlete, signalling only over sealed requests, a committed four-digit check confirmed on both devices on a first introduction. D-4: the in-app scanner stays the only way. Supersedes in part ADR 0033 D-1, D-4 and D-8 |
| [0094](adr/0094-a-delivery-crash-stops-the-drawn-rider-and-nothing-reaches-the-trainer.md) | **A Delivery crash stops the drawn rider, who gets back on and rides on, on a second distance the trainer never reads** — **Accepted 2026-11-22** by the owner on #3017, with every recommendation taken, on the owner's request of the 2026-11-21 tablet session (#3011). For Delivery rounds only. D-2: the grade, the recording and a draft read the ride's odometer; the rider is drawn, and the round played, at the odometer plus a crash offset clamped to [−B, 0], B = 25 m by rule. D-3: a 1.8 s stop, no throw and no contact counted while down. D-4: the distance banked and paid out at 25 % of the ride's speed, never past 12 m/s (option L, lost, recorded). D-5: ADR 0059 D-2.1 restated, its two tests kept unmodified and extended. D-9: the lap race unchanged. D-10: our own clip. Q0 to Q6 answered as recommended. Supersedes in part ADR 0059 D-2.4 and ADR 0065 D-11's second sentence | Accepted |
| [0095](adr/0095-what-a-fit-grade-side-camera-may-report-and-use.md) | **What a fit-grade side camera may report and use** — **Accepted 2026-11-22** on the owner's answers to #3034's five questions. D-2: 5° until an angle's 95 % limits of agreement are measured within ±3° on its engine (#3027), then 1° for that angle on that engine. D-3: a published range measured while pedalling may stand beside the reading of the same measure on the Fit check section, in text, cited, never compared or drawn as a band. D-4: the knee's maximum extension beside the knee at BDC. D-5: no marker, ever. D-6: the pose found by the instance's local model by default, the tablet's, or a hosted model opted in, every engine answering points, not angles. D-7: a fit check's pictures on ADR 0050's sealed path, behind two switches of its own, off by default, the hosted one under the instance one. D-8: OpenRouter reachable on the rider's own key; the app still names no vendor (ADR 0031 D-4). Supersedes in part ADR 0045 D-3, D-9, P5 and D-5, ADR 0030 D-6 and R10, and ADR 0050 D-1, D-5 and D-7 | Accepted |
| [0096](adr/0096-the-open-world-names-its-streets-on-the-road-and-in-the-junction-prompt.md) | **The open world names its streets, on the road and in the junction prompt** — **Accepted 2026-11-23** on the owner's request of 2026-11-22 (#3052) and ruling of 2026-11-23 (#3051), accepted on #3052's pull request #3093. For the open-world ride only: a street's `name` read bounded and cleaned when the area reader asks (D-1), painted on its street from one glyph atlas in one draw call (D-2), and said in the junction prompt (D-3); never stored, logged or sent (D-4). Supersedes in part ADR 0054 D-2.2 and D-5.7 and ADR 0091 D-2's unread `name`. |
| [0097](adr/0097-in-browser-valhalla-is-a-routing-tier-when-there-is-no-instance.md) | **In-browser Valhalla is a routing tier, used when no instance routes a leg** — **Accepted 2026-11-24** on the owner's ruling of that day on #2730. D-1: three tiers behind one `RoutingProvider`, the instance when it answers, else Valhalla in the app on the build's graph with map tiles on, else freehand; a leg the in-app engine cannot route here is drawn straight with a fixed sentence, and only a graph with no road between two points leaves a failed leg. D-2: one state's graph per immutable release on R2. D-3: a tile over 64 MiB is refused at the build (#2347). D-4: the host learns which 28 × 22 km squares a route crosses, named in the request path; disclosed in the policy and the Play answer. D-5: `valhalla-browser` pinned at 0.2.1, its WebAssembly named in the notices by hash, the tier off with `VITE_ROUTING_GRAPH_MANIFEST_URL=none`. D-6: ODbL. D-7: a future CSP goes on the worker's response; the tablet check is owed. Supersedes nothing; ADR 0010 gains one `## Amendments` pointer | #2734 |
| [0098](adr/0098-the-ridden-block-cache-keeps-street-names-on-the-device.md) | **The ridden-block cache keeps street names, on the device** — **Accepted 2026-11-25** on the owner's ruling (option (a)) on #2891's pull request #2966. `RiddenBlockRecord.streets` keeps each street's name, read back under ADR 0096 D-1.3's rules, so a block ridden before names its streets on the road and in the junction prompt (D-1, D-2); still never logged, sent or exported, and erased with the athlete (D-3). Supersedes in part ADR 0096 D-1.4 and D-1.2, for that store alone. |
| [0099](adr/0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md) | **Model sources for modern buildings, trees and railway track, and what a new model owes** — **Accepted 2026-11-26** by the owner on #3256, as proposed. Supersedes in part ADR 0049 D-10's In table. D-1: two rows are added, a Quaternius kit whose own page states CC0, and an individual model under `CC0-1.0`; Kenney stays the stylised world's, Poly Pizza is not a source, and no asset is adopted. D-2: a model is `CC0-1.0` or `CC-BY-4.0`. D-3: a CC-BY credit is the model's `ASSETS.toml` row and the Credits screen, not `third-party-notices.json`. D-4: a new model holds its class's ceiling in `realistic-budget.ts`, a new building model is at most 3 000 triangles, and no whole-world ceiling, `REALISTIC_REMOTE_TRIANGLES` among them, is raised without a tablet measurement recorded. D-5: `ASSET009`. With the survey of six sources and their licence sentences, read 2026-11-26. ADR 0049 gains one `## Amendments` pointer | #3250 |
| [0100](adr/0100-a-saved-route-ride-names-the-street-it-is-on.md) | **A saved route ride names the street it is on, now and then** — **Accepted 2026-11-26** by the owner, on the owner's request of that day (#3245). A route's corridor read asks for a street's `name` and the ODbL store keeps the ones the glyph atlas can paint (D-1); only the route's own street is painted, once 30 m after the route joins it and then at most once a kilometre, where the whole name fits, in the open world's one draw call (D-2); never leaves the device, and the demo bundle names none (D-3). Supersedes in part ADR 0096 D-1.2 and ADR 0054 D-2.2, D-3.3 and D-5.7 for the saved route ride. Amended 2026-11-26 (#3344): the placement rules that landed after acceptance, and the name painted across the rider's lane as a road marking reads | #3245 |
| [0101](adr/0101-the-ai-group-ride.md) | **The AI group ride: a solo ride in a paceline of synthetic riders that coaches the rotation and never drops the rider** — **Proposed 2026-11-26**, for the owner. D-0 records the owner's four rulings of that day, which are decided: the target speed is a true ride average, so the group rides above it on flats and descents and steadier on climbs; instructions are a HUD line and a distinct sound per cue kind, with no spoken voice; no-drop, with a sweep bot and a group that eases with no lower limit, the rider's own physics never tethered; and the patent-risk acceptance extended to group-ride bots and a waiting group, with trainer safety held and a `group-ride-cannot-reach-trainer` gate required. D-1 to D-9 (proposed): the mode, fully on the device with no instance, model or network; the plan and the climbing cap; one seeded rotation and one draft model for every rider; the cue kinds with their draft sentences and sounds, the announcer rank and the rate limits; the safety rules; the risk note, which is not a freedom-to-operate opinion; and why no earlier ADR is amended. Twenty questions (Q1 to Q20) each carry a proposed answer the owner has not given. Supersedes nothing | #3297 |
| [0102](adr/0102-optional-model-touches-in-the-ai-group-ride.md) | **Optional model touches in the AI group ride: one screened line between rotations, and counts for the write-up** — **Accepted 2026-11-28** by the owner on #3459, Q1 to Q9 as recommended; building waits for Phase 2. Extends ADR 0072 D-4, D-6 and D-9, ADR 0083 D-1 and D-2, ADR 0046 D-14 and ADR 0101 D-5 to the group ride. D-1: off by default, behind the AI pacer's consent, and a rider with no instance loses only the line. D-2: the device asks at most once per rotation, only while the rider is `in-line` and no cue is near, and shows the line in its own place, never on the cue line. D-3: a screen stricter than the pacer's (no number at all, no unit, no urging, no rotation instruction, no place, no load-metric trademark, no medical wording). D-4: no heart rate in the prompt. D-5: its own sealed route on the pacer's slot and consent. D-6: six counts and durations sent with the ride's summary, from the debrief's function. D-7: nothing reaches the trainer; the patent note on ADR 0101 D-7 row 4, not an opinion. Nine questions for the owner. Supersedes nothing while Proposed | #3436 |
| [0103](adr/0103-crosswind-and-echelons-no-new-physics-version-now.md) | **Crosswind and echelons: no new physics version now, and the pull-off side follows the wind** — **Accepted 2026-11-28** by the owner on #3463, Q1 to Q8 as recommended, on spike 0043 (#3428). D-1: `PHYSICS_VERSION` stays 2 and the draft stays ADR 0038 D-3's on odometer distances, ADR 0038 D-3.4 and ADR 0101 D-3.3 kept; #3430 parked, #3431 narrowed. D-2: what reopens it. D-3: the model a *go* would build, each figure sourced or marked a feel parameter, with its exact reduction at zero crosswind. D-4: rooms keep version 2's answer. D-5, D-6: a derived slot and a 5.8 m road, if built. D-7: the pull-off side to windward at a crosswind of at least 1 m/s. D-8: a crosswind never reaches the trainer, with a gate case. D-9: the lap race separately. D-10: the patent note. Eight questions (Q1 to Q8), none decided. Supersedes nothing as proposed | #3429 |
| [0104](adr/0104-bots-and-a-group-line-in-a-ride-room.md) | **Bots and a group line in a room: the room runs the line, each device writes its own cues, and nothing a room sends reaches a trainer** — **Accepted 2026-11-28** by the owner on #3464, with Q2 and Q4 changed from the recommendations: a human ride leader may set the line's pace and order, and drop and soft drop are offered beside the default no-drop. A room of kind `ride` may have a group line, set by its creator and off by default; the room runs the solo group ride's rules with several humans and bots filling the line (D-1, D-2), and each device writes its own rider's cues from the line's state, so no rider's instruction is sent to another (D-2.3). A human on the front is brought round after the solo grace; one person may lead in a room made with a leader, and leadership passes to the longest-present human when the leader leaves (D-3); no-drop, the default, waits for the slowest human with no lower limit, drop and soft drop are offered once Phase 2 builds them, and only bots ease (D-4). The voice rule, and #2060's audio-focus measurement before the client merges (D-5). The trainer rule restated in ADR 0101 D-6's words, with gate cases G-1 to G-9 for #3434 and #3435 (D-6). A patent note that is not a freedom-to-operate opinion (D-7). It supersedes in part the 2026-09-28 *"no bot pacer in rooms"*, ADR 0060 D-8 and D-14 Q3, ADR 0067 D-5.1 and ADR 0028 D-7.2 (for a group-ride room with a leader), with dated `## Amendments` pointers on ADR 0060, 0067, 0028 and 0038. Ruling 4 of 2026-11-26 reaches a room for D-7 rows 1 and 2; rows 3 (a human leader) and 4 (the class element) go to #1234's counsel brief. Every answer to Q1 to Q12 is recorded | #3432 |
| [0105](adr/0105-a-project-run-hosted-instance-as-an-optional-service.md) | **A project-run hosted instance, as an optional service** — **Accepted 2026-11-29** by the owner, on the owner's rulings and answers of that day. D-1: optional; ADR 0036 D-3 and D-7 hold, never the default, leaving costs a re-sync. D-2: device keys stay (no passwords), a username and email sign-in and recovery, a mailed link on the hosted instance only on stated conditions, passkeys next, the hosted card compiled into the app. D-3: free sync, history and rooms within limits; paid hosted AI. D-4: a US-region VPS, invite or approval first, abuse controls before `open`, GDPR for EU riders. D-5: the project can read synced data, and the policy says so. D-6: Share mode back on a project-paid key, for this instance only, Q10 consent kept, 30 write-ups a month per paying rider and a $50-a-month ceiling (hosting plus model) reserved at the worst case, with a proven alarm. D-1.6: sync from the native apps only. D-4.6: the project's owner moderates the beta. D-8.1: counsel before the paid plan takes money. Still open: Q1, Q2, Q3, Q4(b), part of Q5, Q8, Q9, Q10. Supersedes, on the hosted instance only, ADR 0046's 2026-10-09 entry and 2026-11-14 point 5, and ADR 0047 D-8's no-link rule; extends ADR 0047 D-6 | #3504 |
| [0106](adr/0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md) | **Paying for the hosted service: a fee buys service, never code** — **Accepted 2026-11-29** by the owner, on the owner's rulings and answers of that day. D-1: the code stays free; the fee buys the project's capacity and model spend, so it is not sponsorware under ADR 0057 D-3.3. D-2: 3 free write-ups once per new hosted account. D-3: $3 a month or $25 a year, USD, tax included. D-4: one entitlement per athlete from a signed webhook; no card on the instance. D-5: sold on the web through Paddle as merchant of record, no purchase UI in the apps at first, with the store rules as the reason. D-6: cancellation, and a full refund within 14 days of the first charge or a yearly renewal; a lapsed plan loses no data. D-7: a self-hoster sees nothing paid. Still open: Q5 (Apple and no in-app purchase), Q7 (donations). Supersedes nothing | #3504 |
| [0107](adr/0107-quaternius-cc0-kits-are-admitted-for-the-animals-in-the-fields.md) | **Quaternius CC0 kits are admitted for the animals in the fields** — **Accepted 2026-11-29** by the owner on #3527, writing down the owner's ruling of 2026-11-28 on #3384. Supersedes in part ADR 0099 D-1: its Quaternius row's *For* column adds the animals in the mapped fields (#3286), per kit; the first kit is the Farm Animal Pack. No row is added and no rule of the row changes; ADR 0099 gained one dated `## Amendments` entry pointing here | #3475 |
| [0108](adr/0108-new-installs-start-in-the-realistic-world.md) | **New installs start in the realistic world** — **Accepted 2026-11-29**, on the owner's ruling of that day on #3523. D-1: with nothing stored a device rides the realistic world; D-2: a stored choice is kept both ways, the stylised world as the stored `'off'`; D-3: an existing install that never chose moves too; D-4: offline, a failed load and a device too slow for the realistic floor fall back to the stylised top in the existing words; D-5: the realistic download and the corridor read now happen by default. Supersedes ADR 0026 D-3's stylised default only; ADR 0026 gained one dated `## Amendments` entry pointing here | #3523 |
| [0109](adr/0109-a-post-quantum-hybrid-kem-for-sealed-requests.md) | **A post-quantum hybrid KEM for sealed requests** — **Accepted 2026-12-07** by the owner, on the owner's request of that day for quantum-safe encryption and the owner's rulings on its six questions the same day, after four security reviews of the text. D-1: a second sealed suite, X-Wing (MLKEM768-X25519) with HKDF-SHA256 and AES-256-GCM, `0x647a / 0x0001 / 0x0002`; D-2: the instance uses Node 26's WebCrypto, the device `@noble/post-quantum` on six conditions, with no platform branch yet; D-3: the port grows by the KEM and `Nk`, gated by both X-Wing drafts' and the HPKE-PQ vectors; D-4: a third instance key in an `oyl-instance-key-v2` statement old devices skip; D-5: `v: 2`, a hybrid-required flag in the card, a sealed probe for older pins, and no going back; D-7: an early-refuse setting and `v: 1` counts; D-8: signatures later, records counter-signed rather than re-signed. Supersedes ADR 0047 D-1, D-3, D-4, D-6, D-8 and D-9 and ADR 0014 D-2's no-dependency rule in part; ADR 0047 and ADR 0014 each gained one dated `## Amendments` pointer. Measured in spike 0048; built in #3913 | #3903 |
| [0110](adr/0110-the-ai-pacer-and-ai-bots-on-the-hosted-instances-key.md) | **The AI pacer and the AI bots on the hosted instance's key** — **Accepted** by the owner on 2026-12-09. On the project's hosted instance only, in Share mode, with a monthly minutes allowance set, on the project's key only, under the ride's consent naming the service's origin; every self-hosted instance unchanged. Supersedes ADR 0071 D-5.1 and ADR 0072 D-8.1 in part; each gained one dated `## Amendments` pointer | #4004 |
| [0111](adr/0111-ios-18-pairs-sensors-through-accessorysetupkit.md) | **iOS 18 and later pairs sensors through AccessorySetupKit, with the plugin's list as fallback** — ⚠️ **superseded by ADR 0120 on 2026-12-28.** **Accepted 2026-12-22** by the owner, with Q1 to Q6 answered as recommended. Apple's accessory sheet is the preferred chooser on iOS and iPadOS 18 and later, *Can't find your …?* opens the plugin's list, iOS 17 is unchanged and the plugin keeps every GATT call. Supersedes the owner's D-7 on #15 for iOS pairing only; D-9 kept. ADR 0018 gained one dated `## Amendments` pointer | #3604 |
| [0112](adr/0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md) | **Preset routes on famous US roads** — **Accepted 2026-12-13** by the owner, on the owner's rulings of that day quoted in the epic #4334. Ten built-in routes with their real names (never an event's), each line drawn on the project's own basemap and committed under ODbL 1.0 with no OSM id, heights from USGS 3DEP and never Copernicus; a trainer segment for Mount Blue Sky, Mount Lemmon and Hurricane Ridge as a distance range on the same line; offered for any solo ride, never a room's course; a ride records like any other, the preset never becomes a saved route; steep ramps ridden as they are; no closure notes; the Central Park loop as the suggested first ride, with flat or rolling routes listed before climbs. Supersedes in part ADR 0064 D-1, D-6.2, D-7.2, D-8.1 and D-9.2's place-name half, ADR 0032 D-1 item 2, ADR 0012 D-4 and ADR 0054 D-3.6; each gained one dated `## Amendments` pointer | #4334 |
| [0113](adr/0113-the-animals-in-the-fields-may-stand-on-open-rural-ground-no-land-use-maps.md) | **The animals in the fields may stand on open rural ground no land use maps** — **Accepted 2026-12-14** by the owner, as written, in #4366's pull request #4372. Widens ADR 0107 D-1's *For* cell from the animals in the mapped fields to the animals in the fields: a mapped meadow, grassland or farmland, and open rural ground the land mask reads where no land use is mapped. No model is added and no ceiling is raised. Supersedes in part ADR 0107 D-1, which gained one dated `## Amendments` pointer on acceptance | #4366 |
| [0114](adr/0114-scenery-traffic-in-a-delivery-round-and-a-slow-car-ahead-as-a-scored-hazard.md) | **Scenery traffic in a Delivery round, which the rider is drawn clear of, and a slow car ahead as a scored hazard** — **Accepted 2026-12-17** by the owner, on the owner's answers of that day, [recorded on #2971](https://github.com/openzigs/onyourleft/issues/2971#issuecomment-7826311362). The ordinary ride's scenery-traffic model (#3283, the owner's rulings of 2026-11-28) in a round: never scored, never announced or heard; a rider who steers into an oncoming car's lane is drawn eased to the middle lane while it passes; no car on a scored hazard's stretch or across a parcel stop on the oncoming side; a function of the drawn distance; drawn in the Delivery belt's obstacle call, no ceiling raised. Adds a fourth moving hazard on built-in levels, the slow car ahead: distance-driven, scored on contact, announced and heard as `hazard-car`. Supersedes in part ADR 0065 D-10.2, which gained one dated `## Amendments` pointer | #2971 |
| [0115](adr/0115-every-built-in-course-may-be-a-rooms-course.md) | **Every built-in course may be a room's course, named by its id and never sent** — **Accepted 2026-12-20** by the owner, on their ruling of that day on #4590: *"All courses should allow group rides."* A room on a built-in lap circuit, a preset route or one of its trainer segments is made with the course's stable id, the SHA-256 the maker's app computed for the road and the course's length and grade steps, and with no GPX. The instance stores the id and serves it to the room's members; it holds no geometry and no catalogue, so ADR 0028 D-7.1's *no course content served from an instance* is kept. Each rider's app loads the course from its own bundle and rides it only if its digest is the room's; an app without the id, or with another version of the course, says so in a sentence. No Delivery level is offered in a room yet (its Q1). Supersedes in part ADR 0060 D-11.3, ADR 0064 D-8.1, ADR 0065 D-8.1, ADR 0112 D-8.1, ADR 0028 D-7.1's first sentence and a statement of fact in ADR 0104 D-7 row 4, each of which gained one dated `## Amendments` pointer | #4590 |
| [0116](adr/0116-a-late-corridor-is-taken-up-while-the-ride-runs.md) | **Map data that finishes loading late is taken up while the ride runs, past what the rider can see** — **Accepted 2026-12-22**, on the owner's ruling of that day on #4408: *"Yes: scenery that finishes loading late may appear during the ride. It comes in at a distance, so that nothing pops up beside the rider."* A chosen route's read still running when its ride starts runs on, and its corridor is planned a few milliseconds at a time and taken up once, less a box round the rider that stays the procedural world for that ride. The read asks for the same tiles as before, ends with the ride, and no other read runs while a ride records. A room has no such read; a Delivery round is never begun by one. Supersedes ADR 0054 D-2.4 in part | #4408 |
| [0117](adr/0117-the-realistic-worlds-clear-day-light-its-grade-and-shade-made-on-the-device.md) | **The realistic world's clear-day light, a grade inside AgX, the road in its photograph's hue, and shade made on the device** — **Accepted 2026-12-22** ([ruling](https://github.com/openzigs/onyourleft/pull/4687#issuecomment-7974197470)). On a clear day the sun is 1.5 and the sky's fill 0.78 of ADR 0026 D-9's solved light, with haze as thin as `world.ts`'s floor allows and an exposure of 1.06; the tone mapping is three's AgX with a look written into three's own `CustomToneMapping` hook; the road is drawn at the gradient tint's luminance, exactly, in the asphalt photograph's mean hue; the tarmac's tone stays inside the wear's clamp and the grass varies and wears beside the road. Soft shade may be worked out on the device in a window that follows the rider (#4682), with no light class and no shadow map. Supersedes in part ADR 0026 D-9 and one sentence of its *What does not change*; ADR 0026 gained one dated `## Amendments` pointer | #4639 |
| [0118](adr/0118-a-built-in-routes-light-worked-out-offline-and-shipped-under-odbl.md) | **A built-in route's light, worked out offline from map data and shipped with the app under the ODbL** — **Accepted 2026-12-24** by the owner, D-7's four questions as recommended. The files `light:bake` writes are treated as a Derivative Database of OpenStreetMap, offered under ODbL 1.0 with the presets' notice and credit, committed, and counted in the realistic world's build ceiling. The Central Park loop's are committed (#4846); until another route's are, its rides draw the light the device works out |
| [0119](adr/0119-other-riders-in-a-room-are-drawn-now-at-the-gap-the-room-has.md) | **Other riders in a room are drawn now, at the gap the room has** — **Accepted** 2026-12-26, on the maintainer's decisions of that day on #4957. Supersedes ADR 0037 D-4 item 4. D-1: every rider in the newest frame, this one included, is carried along the route to now, and each of the others is drawn as far from this rider as the room has them. D-2: for at most 2.5 frames. D-3: what a frame corrects is eased over half a second, never backwards, so a rider who stops is left up to a few metres on. D-4: the draft's sums, the trainer and what a room sends are untouched | #4957 |
| [0120](adr/0120-the-ios-app-pairs-sensors-from-its-own-list-again.md) | **The iOS app pairs sensors from its own list again, and Apple's sheet is switched off** — **Accepted 2026-12-28** by the owner. Supersedes ADR 0111: an iPad on iPadOS 27 could not pair a trainer through the sheet, for a reason not known, and paired it from the app's list. `Info.plist` declares no AccessorySetupKit key and CI refuses a build that has one; the sheet's code stays, switched off. D-4 lists what is measured on real devices before it returns. ADR 0111 and ADR 0018 each gained one dated `## Amendments` pointer | #5031 |
| [0121](adr/0121-microsofts-rocketbox-people-and-movements-beside-the-road.md) | **Microsoft's Rocketbox people, and their movements, beside the realistic road** — **Accepted 2026-12-29** by the maintainer, who approved the source the day before. Twelve adults and nine movements of the library, `MIT`, at one commit, cut and packed by this repository's scripts; the originals are never committed, no maker's mark is worn, and Microsoft's notice is in the app. The rider and the scenery cyclists stay MakeHuman's. Supersedes ADR 0049 D-9 and D-10, ADR 0099 D-2 and ADR 0026 D-4 in part | #5034 |
| [0122](adr/0122-a-road-bike-modelled-by-a-script-here-with-maps-baked-from-it.md) | **The realistic world's road bike is modelled by a script here, with maps baked from it** — **Accepted 2026-12-29**, as an ordinary technical decision; the maintainer approved the shape and the paint schemes on 2026-12-28. A moving tablet ride is still to be measured, before the release that carries it. Supersedes one sentence of ADR 0049 D-8 (the parametric bicycle stands) and keeps the rest: no bicycle is downloaded. Three levels (12 000, 3 690 and 684 triangles at most), one set of maps for the paint and one for every other part, three paint schemes shipped and one loaded. The bicycle's own texture and build ceilings rise to 7 MiB and 4 MiB; no whole-world ceiling moves. ADR 0049 gained one dated `## Amendments` pointer | #5037 |
| [0124](adr/0124-a-hard-daily-ceiling-on-map-requests.md) | **A hard daily ceiling on map requests, held by a Worker on the free plan** — **Accepted 2026-12-29**. `apps/map-host` answers for the map host's bucket, only the files the shipped apps name and only by a bounded byte range, on a route that fails closed at 100 000 requests a day. It keeps nothing and caches nothing (a cached request is still counted). In the app, one gate per host stops asking when the host refuses, tells the rider once and tries again after a pause that doubles. Nothing is deployed. Supersedes ADR 0010 D-1's *Serving* row in part | #5060 |
| [0125](adr/0125-a-button-may-name-the-service-a-ride-is-saved-for.md) | **A button may name the service a ride's file is saved for** — **Accepted**, 2026-12-30; the owner asked for the button on 2026-12-29. *Send to Strava* saves the ride's file, trimmed by the rider's privacy zones, and opens Strava's upload page in their own browser; the app sends nothing. Supersedes ADR 0009 L1's *"or a UI label"* and R3's list of approved strings, for Strava alone; no logo, no claim of a connection, and the non-affiliation sentence stays | #5064 |
| [0126](adr/0126-the-huds-pause-eases-the-trainer-to-a-flat-road.md) | **The HUD's Pause eases the trainer to a flat road, and Resume walks the hill back** — **Accepted 2026-12-29** by the maintainer, who asked for it in #5056. In every game ride where the game drives the gradient, *Pause* walks the grade in force to 0 % at 2 % a second, and writes nothing on a flat road or a descent; *Resume* walks the road's grade back at the rate the ride started at. Control is kept, a workout's pause and the recorder's automatic pause are unchanged, and a refused write is handled as during a ride. Supersedes ADR 0087 D-5's title in part; ADR 0087 gained one dated `## Amendments` pointer | #5056 |
| [0127](adr/0127-a-rider-links-strava-once-and-each-finished-ride-uploads.md) | **A rider links Strava once, and each finished ride uploads by itself** — **Accepted 2026-12-30, for building it against a stand-in only**; ⚠️ nobody has signed up with Strava, and that is a separate decision. The plan: one scope, a separate token helper that holds the client secret and stores nothing, uploads straight from the device and always trimmed by the privacy zones, nothing in the browser copy, and kept apart from the AI write-up. Supersedes ADR 0009 D1's premise and parts of L1, L4, R3 and R5, ADR 0125 D-1 and D-3, and ADR 0036 D-7 in part, each from the moment it names; the exception to D-7 is not in force. Each gained one dated `## Amendments` pointer | #5106 |
| [0128](adr/0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md) | **Upcoming group rides and races for riders with an account, pacer rides that always run, and results a rider opts in to** — **Accepted 2026-12-30** by the maintainer; nothing is built, and building starts after release 0.11. An event is a row on the instance and an ordinary room is made from it shortly before its start, started by the room's clock. Only for riders with an account, held by the instance, with room for a paid membership where an operator sets one (ADR 0129's to design); who is coming is a size and never a list, and a name in a race is the rider's choice. *My results* is off until a rider turns it on and holds nobody else's data; a second switch lets riders who raced together compare names, days and times, read live and never copied; a race's finish order gets an end date. Categories are watts per kilogram, worked out on the device, and a weight is never shown. A trainer is still sent only the slope at its rider's own place; that place may start beside a pacer, and move up to a quarter faster or slower than the rider's own speed to hold a group. Supersedes parts of ADRs 0028, 0038, 0051, 0060, 0067, 0104, 0105 and 0115 | #5111 |
| [0129](adr/0129-a-membership-for-riding-together-on-the-hosted-server.md) | **A membership for riding together on the hosted server, and a higher tier for AI** — **Accepted 2026-12-30** by the maintainer, but for the public wording, which is still open; nothing is built, no checkout is open, and nothing changes while the beta runs. On the project's hosted server the beta is free for everybody; after it, group rides, races, results and comparing need a membership ($4 a month or $35 a year), AI write-ups are a higher tier priced once measured, and the first month is free. Riding alone, sync, export and deletion stay free, a self-hoster pays nothing, and a ride under way is never stopped by a payment. From the day the beta ends it supersedes ADR 0105, ADR 0106 and ADR 0110 in part | #5116 |
| [0130](adr/0130-administering-riders-from-a-computer.md) | **Administering riders from a computer: a riders page, sign-in records, and an audit log** — **Accepted 2026-12-30, but for its published words**. The pages about riders are built and, since #5326, on for the hosted instance, their words being published; the records of sign-ins are built and off there until theirs are. The owner alone, on the admin listener alone, sees every account, each sign-in of the last 90 days (when, how, the kind of device and the country, never the internet address) and both logs on one page. Nobody else gets anything, and the answers they get instead are named. The owner's look-ups are logged, and admin actions are kept 3 years. A self-hosted instance keeps no sign-in records unless its operator turns them on. Holds the proposed words for the privacy policy, the other published pages and the two stores' forms, which are still open. Supersedes ADR 0069, ADR 0105, ADR 0047 and ADR 0080 in part | #5121 |
| [0131](adr/0131-the-wrong-address-answer-gives-no-address.md) | **The answer at a wrong address does not give the admin pages' address** — **Accepted 2026-12-30** by the maintainer. The 421 says how the owner finds the right address, and does not give it, because the admin listener's name is what keeps another program on the owner's computer from being sent the sign-in. Supersedes one part of ADR 0130 D-2.9, and the same words in D-2's table; ADR 0130 gained one dated `## Amendments` pointer | #5122 |
| [0132](adr/0132-how-the-riders-pages-log-count-and-ask-again.md) | **How the riders pages log a look-up, count a day of them, and ask for the passkey again** — **Accepted 2026-12-31** by the maintainer. The riders shown in a day are counted from the log over every session, and at 200, 1,000 and 5,000 the phone is told. Each session is asked for its passkey again after 200 riders shown. Accounts and Rooms are logged and counted whatever the setting says. Supersedes parts of ADR 0130 D-2 (check 8), D-2.10, D-6 and D-7 | #5119 |
| [0133](adr/0133-the-way-out-is-recorded-once-an-hour-and-is-no-first-sign-in.md) | **A suspended account's way out is recorded once an hour for each device, and is not a device's first sign-in** — **Accepted 2027-01-01** under the maintainer's delegation for ordinary ADRs. The rest of the hour's are counted. A device let in by a code is recorded as new at its first full session, which a mark on its key remembers while the sign-in records are on. Supersedes parts of ADR 0130 D-3; ADR 0130 gained one dated `## Amendments` pointer | #5122 |
| [0123](adr/0123-a-copy-of-the-app-that-opens-in-a-browser.md) | **A full copy of the app opens in a browser, at a permanent address on Cloudflare Pages** — **Accepted 2026-12-29**, on the maintainer's decision of that day (#5059) that there is to be one. The address is one origin for good, shared with neither the demo nor the website, because rides are stored under it. Cloudflare Pages rather than GitHub Pages, for response headers of our own. A policy with no `'unsafe-eval'`, for which the texture transcoder is rewritten in two places in this build alone. A workflow started by hand builds a tagged release for the maintainer to upload, with the files earlier releases' open pages may still ask for |

**0012 is deliberately absent from that list and is not free** — see the row for it below.
⚠️ **0021 is no longer absent**: [#330](https://github.com/openzigs/onyourleft/issues/330) wrote it
on 2026-09-22 and the reservation is consumed, so a reader who remembers this paragraph saying it was
reserved and unwritten is reading the old file. The list is **still** not contiguous, for a new
reason: **0029, 0030 and 0031 are claimed by the camera-decision work
([#378](https://github.com/openzigs/onyourleft/issues/378)–[#381](https://github.com/openzigs/onyourleft/issues/381)),
in a pull request opened the same day as this one**, and **0032** is written above. That is why #248
took 0032 rather than 0029: a written ADR cannot be renumbered without breaking citations, so two
branches taking "the next free number" at once collide, and the cheap avoidance is a gap.

### An ADR may now carry a dated `## Amendments` section

[ADR 0013](adr/0013-adr-amendments.md) (#147) adds one mechanism beside supersession: a dated entry
**appended** to an `## Amendments` section at the end of an accepted ADR, recording that a statement
of fact in the body has become false. The body is still never edited, `Status` does not change, and
**reversing a decision still needs a superseding ADR**. Rule `ADR003` enforces the shape.

**This index does not gain a row per amendment** (ADR 0013 D-6): an amendment is a change within an
ADR, found by reading it, and a second partial copy of the amendment logs here would drift. Four
ADRs carry one today — [0001](adr/0001-licence.md), for the deferral pointer #119 reports;
[0008](adr/0008-mobile-client-architecture.md), for the rendering gate that was waived rather than
passed; [0010](adr/0010-map-tiles-and-routing.md), for the archive size #54 measured at 138.0 GB
against D-3's ~120 GB; and [0011](adr/0011-stream-storage.md), for the sentence #147 was opened for.
⚠️ This sentence said **two** until #54, and had been wrong since ADR 0008's was appended — which is
the drift D-6 predicts, arriving in the paragraph that explains why the index does not track them.

### Claimed by open issues — **check here before you pick a number**

The numbering below is **settled**. It was contested — 0002, 0006 and 0008 were each claimed by two
open issues (#97) — and it is resolved here in favour of the number that merged ADRs already cite,
because a citation in a merged document is a fact and an acceptance criterion in an open issue is
still a proposal.

| Number | Owner | Status |
|---|---|---|
| 0001 | #18 — licensing | Written |
| 0002 | #57 — local-first architecture | Written |
| 0003 | #20 — platform support matrix | Written |
| 0004 | #21 — privacy and location | Written |
| 0005 | #22 — tech stack | Written |
| 0006 | #58 — FIT codec licensing | Written |
| 0007 | #59 — patent posture | [Written](adr/0007-patent-posture.md) |
| 0008 | #86 — mobile client architecture | [Written](adr/0008-mobile-client-architecture.md). Cited as "ADR 0008" by `0005-tech-stack.md` (four times), by ADR 0003 and twice below. |
| 0009 | #19 — clean-room posture | [Written](adr/0009-clean-room-posture.md). Renumbered from 0002, which #57 holds. |
| 0010 | #60 — map tiles and routing | [Written](adr/0010-map-tiles-and-routing.md). Renumbered from 0008, which #86 holds. |
| 0011 | #27 — stream storage | [Written](adr/0011-stream-storage.md). Renumbered from 0006, which #58 holds. Records the measured cost: **22.2 KiB per recorded hour** for a 1 Hz eight-channel ride. |
| 0012 | #64 — the data licence, and the ODbL question for stored segment geometry | [Written](adr/0012-data-licence.md). The reservation this table made for it (#119) is now consumed. [ADR 0001](adr/0001-licence.md)'s *Data* section deferred the question and named "ADR 0007" as its destination — but 0007 is the [patent posture](adr/0007-patent-posture.md) (#59) and says nothing about ODbL, so the pointer resolved to the wrong document; ADR 0001 carries an amendment recording that, and this row is where it now lands. **ADR 0012 discharges the deferral rather than restating it**: a stored segment's geometry is the athlete's own recorded trace and carries no OSM Contents (D-1), so the segment corpus is not a Derivative Database and §4.4 is not engaged (D-2). The rule that binds later work is **D-3** — a matcher that needs OSM way identifiers stores them in a *separate* store which is then ODbL, never as fields on `SegmentRecord`. **#64 and #73 are unblocked.** ADR 0001's attribution constraint is untouched (D-5). |
| 0013 | #147 — amending an accepted ADR | [Written](adr/0013-adr-amendments.md). Took 0013 rather than 0012 **on purpose**: 0012 was reserved one row up and still unwritten, and consuming it in the same pull request that reserved it would have moved #119's dangling pointer down a row instead of repairing it. |
| 0014 | #61 — portable identity | [Written](adr/0014-portable-identity.md). Took 0014 rather than 0012, which was reserved one row up and unwritten at the time. |
| 0015 | #24 — dependency licences | [Written](adr/0015-dependency-licences.md). Classifies every dependency licence by **closure** rather than by path alone, and rules on the six that `docs/agents/licence-boundary.md` §3 had carried as deferred. Enforced by `DEP001`. |
| 0016 | #87 — `Unlicense` | [Written](adr/0016-unlicense.md). The first time ADR 0015 D-4's fail-closed branch actually fired: #87's `@capacitor/cli` reaches `bplist-parser` and `bplist-creator` (`Unlicense`) through `xcode`, and `DEP001` stopped the build. **Extends D-2's set rather than superseding anything** — build-time under either path, distributed under `apps/` only. ADR 0015 carries an amendment saying its own §Consequences named this as the example that had not happened yet. `Zlib`, the other name in that sentence, is deliberately still unruled. |
| 0017 | #202 — the workout file format | [Written](adr/0017-workout-file-format.md). #14's scope proposed adopting the de facto format; ADR 0009 R1 has no permitted route to its element set (no published specification, and every open implementation is GPL/AGPL, which §3 makes fatal under `packages/`) and ADR 0006 R2's provenance column would read "recalled". So the format is **ours** — JSON mirroring the model, one key that is both identity and version, and an unknown key refused rather than ignored because a silently dropped field would ride a different workout against a machine applying resistance to somebody. **Adopting the de facto format is filed as #210 rather than deferred inside the ADR.** The cost is stated plainly: the free library is not bought, and #14's corpus criterion is superseded rather than met. |
| 0018 | #15 — the native client platform | [Written](adr/0018-native-client-platform.md). #15 names this *"the decision this epic must make first"*. Extends [ADR 0008](adr/0008-mobile-client-architecture.md) D-1 to iOS rather than superseding it; strikes Flutter and Kotlin Multiplatform on #15's **first** criterion (a second sensor implementation in a second language is not an adapter addition) rather than on any licence, and defers a desktop client because `webbluetooth` ships licence-variant majors — 3.x MIT, 4.x BSD-3, **5.x GPL-3.0, 6.x BUSL-1.1**. **It does not claim background recording works**: that is [spike 0002](spikes/0002-background-recording.md)'s blocked column and D-4 is conditional on the measurement nobody here can take. |
| 0019 | #221 — how a signed activity record travels in an export | [Written](adr/0019-signed-records-in-an-export.md). A record leaves as **its own `.record.json` beside the activity file**. Rules out inlining it in the account manifest (the manifest carries the privacy zones and is the most sensitive file in the archive; a record is the least, and welding them means an athlete cannot share one ride's record without sharing their home address) and rules out a FIT developer field on a **technical** ground rather than a licensing one — it is circular, because `contentHash` is the digest of the file the record is being put inside. **The ADR 0006 question #221 asks is answered rather than dodged**: a developer field is not forbidden, and it is not worth a provenance argument for a publishing decision with a free alternative. Also records the distinction that matters to a holder of an archive — `verifyRecordSignature` applies, `verifyActivityRecord` does not, because the file beside the record is a re-encode. |
| 0020 | #238 — display units | [Written](adr/0020-display-units.md). Two questions the issue deferred, both answered by the owner before any code was written because both decide the shape of a **stored** setting: **one switch** covering distance, speed, elevation and weight rather than four, with the miles-for-distance-and-metres-for-climbing combination it forecloses named as an accepted cost; and **on the athlete row** rather than per device, so it travels with the account export and survives an erase-and-reimport. Also records what makes "every screen follows it" checkable rather than asserted — a formatter that returns a value and its label together, and a source scan that fails the build on a hand-written unit literal anywhere outside `apps/web/src/units/`. |
| 0021 | #330 — racing another rider's ghost | [Written](adr/0021-racing-another-riders-ghost.md), 2026-09-22. ⚠️ **The reservation is consumed and a reader who remembers this row saying *"Reserved, not written"* is reading the old file.** It was the first live reservation since #64 consumed 0012, and it is why [#340](https://github.com/openzigs/onyourleft/issues/340) took 0022; it was claimed before #340 was filed, while both this file and `docs/agents/conventions.md` §7 still said 0021 was free with no reservation — the check `docs/agents/conventions.md` §7 asks for is this table, so a claim that never reaches it is a claim that cannot be checked. ⚠️ **What it decides is not what its issue's title says.** #330 is titled *"superseding ADR 0007 D4's ban"* and its first acceptance criterion asks the ADR to supersede D4's ghost line; **ADR 0021 does not, and says why at length.** [ADR 0007](adr/0007-patent-posture.md) **D5** requires all three of a changed fact, a superseding ADR and the owner's decision on the record, **in that order**, and on 2026-09-22 the first and third were **not** satisfied: no claim has expired, been held unpatentable, been abandoned or been licensed to us, and the owner's [#488](https://github.com/openzigs/onyourleft/issues/488) Q6 decision is about **live racing**, which [ADR 0028](adr/0028-racing-fairness.md)'s own amendment says leaves D4 untouched. So 0021 is `Accepted` for **D-1 to D-6** — engineering and privacy rulings it is entitled to take — and its **D-7 is the question put to the owner**, with three options and their consequences. What it adds beyond the refusal is real: the claim chart [spike 0005](spikes/0005-live-racing-patent-read.md) deliberately did **not** draw, because that spike charts a **live** race and says *"a race with a ghost in it is D4's, not this document's"*; the finding that a replayed cross-rider ghost fails the same **archived class** element that carries the whole distance for a live race, **and** the ranked-list element, so more remains than D4's own sentence implies; a design-around list in ADR 0007 D2's shape; and **D-5, the privacy half, which is decided outright and does not wait on the owner** — consent is separate from sharing, a ghost whose privacy-zone trim touches the raced route is not offered at all, and #93's double-duty test is replaced by **two** tests built in a stated order. [ADR 0007](adr/0007-patent-posture.md) gains its **first** `## Amendments` entry, recording that D4's third bullet understates what remains and that D4 itself is unchanged. [#331](https://github.com/openzigs/onyourleft/issues/331) stays blocked. |
| 0022 | #340 — a CC0 model pack for the game's scenery | [Written](adr/0022-game-scenery-model-pack.md). Reverses [#240](https://github.com/openzigs/onyourleft/issues/240)'s founding premise that the world is *"generated at runtime from the athlete's own imported route and nothing else"*, on the owner's ruling of 2026-09-16 on #302, and says what that premise bought before it is traded: no asset to licence, no provenance to track, no third party to credit. Names **Kenney.nl** — one author, one house style — and the discriminator is checkable rather than aesthetic: Kenney publishes **GLB**, Quaternius publishes only *"FBX, OBJ, Blend"*, and a format the upstream pack does not publish means `ASSETS.toml`'s `source` and `sha256` columns describe different files. **Five of the six kinds get models**; `post` stays procedural because a 1.1 m marker has no silhouette to buy. **Only the geometry is bought** — every placement decision in `scatter.ts` stays generated, which is what keeps #240's *"a route the athlete imported is the one world"* true. Records that #341's cited baseline is not in fact committed: validation 0002 Part F's results table is empty and the real numbers are in a #323 comment. ⚠️ **Since [ADR 0026](adr/0026-realistic-game-world.md) (#431), D-1's *"one CC0 source"* and D-2's *"one author, one house style"* are superseded**, and a reviewer who remembers them as the rule for every asset is reading the old row: they still describe the **stylised** world, which is kept as the low rung, and the realistic world is governed by ADR 0026. D-4's list — every position still generated from the route — stands; its heading's *"only the geometry is bought"* does not, in the realistic world, where surfaces are bought too. |
| 0023 | #357 — CC-BY for committed assets | [Written](adr/0023-cc-by-assets-and-attribution.md). The second time a licence gate's fail-closed branch produced an ADR rather than a waiver, after [ADR 0016](adr/0016-unlicense.md) — and the first where the condition the checker itself named (*"a licence nobody has an asset for is a licence nobody has read"*) came true. Admits **`CC-BY-4.0` under `apps/` only**, on the owner's ruling that better-looking models are worth an attribution obligation. Its substance is not the widened list: CC-BY is the first identifier in either set that carries a **continuing** obligation, so `ASSETS.toml` gains `creator`, `url` and `modified`, a new **`ASSET006`** makes their absence a red build, and [#358](https://github.com/openzigs/onyourleft/issues/358) generates the in-app credits from them rather than from somebody maintaining a list. **`CC-BY-NC` stays forbidden everywhere** — two letters apart, non-OSI, and asserted with the attribution keys present so that recording them cannot be read as rescuing it. **ADR 0015's dependency tables are deliberately NOT extended**, so the asset sets and `DEP001`'s sets now differ; ADR 0015 carries a dated amendment and a test asserts the divergence. |
| 0024 | #403 — the offline and caching posture | [Written](adr/0024-offline-and-caching-posture.md). ⚠️ This table had no row for it, or for 0025, until #431: both were written and indexed above without reaching this table, which is the check `docs/agents/conventions.md` §7 names. |
| 0025 | #432 — an app-store additional permission | [Written](adr/0025-app-store-additional-permission.md). |
| 0026 | #431 — the trainer game's world goes realistic | [Written](adr/0026-realistic-game-world.md). The owner's ruling of 2026-09-20, reaffirmed 2026-09-21. **Supersedes ADR 0022 D-1 and D-2**, and D-7's second bullet in its means — a derived asset reproducible from a recorded input by a committed script (#430) replaces D-1's committing of the upstream bytes, and coherence per quality rung replaces *"one author, one house style"*. **The engine, the renderer and the procedural placement do not change**; the stylised Kenney world is kept as the low rung, the default and the precached world, and the realistic set is fetched only when a rider asks for it, which **narrows ADR 0024 D-2**. Every question that needs the device is left to #457 by name, and the optional native renderer stays #433/#434's. ADR 0022 carries an amendment pointing here; ADR 0024 gets one only when the first realistic asset is excluded from the precache, because until then nothing in it is false (ADR 0013 D-3). ⚠️ **That has now happened**: the pull request that landed #430, #425, #474 and #369 committed the first realistic assets, excluded them by rule, and appended ADR 0024's amendment of 2026-09-22 — §"The realistic world" below. |
| 0027 | #483 — a tab left behind by another tab's update | [Written](adr/0027-a-tab-left-behind-by-another-tabs-update.md). An **ADR rather than an appended amendment to [ADR 0024](adr/0024-offline-and-caching-posture.md)**, which is the first question it had to answer: [ADR 0013](adr/0013-adr-amendments.md) D-3 puts the line at *"the moment a correction would change what a reader should **do**, it is a decision"*, and this adds a rider-facing state and a rule about when a page may reload. It **reverses nothing** in D-3 — all four rules stand — and applies D-3's own posture to a second tab: the left-behind tab is told (`superseded`), the repair is a rider's press rather than an automatic reload, and **nothing reloads a tab that is recording or paused** (`superseded-deferred`). Its substance is the **signal**: not `controllerchange`, which fires with nobody having asked on the first ever activation on an origin ([#467](https://github.com/openzigs/onyourleft/issues/467)) and would reload every first visit, but a worker this tab was *offering* leaving `installed` for anything other than `redundant`. Records what it does **not** repair — the stale chunk still fails until the reload — and the one case that is undetectable, a watcher built after the new worker has already activated. |
| 0028 | #465 — how a race is fair | [Written](adr/0028-racing-fairness.md). ⚠️ **Accepted, with five questions explicitly NOT decided and named as the owner's** — the alternative, `Proposed`, was rejected because four of its decisions bind work that is already filed and an ADR a reader is told not to rely on cannot bind anything, which is [ADR 0007](adr/0007-patent-posture.md)'s own reasoning for the same choice. Its **D-0** is why an Accepted status cannot cause code to be written against an unanswered question: nothing may be built until three blocks clear — [#7](https://github.com/openzigs/onyourleft/issues/7) (there is no server in Phase 1, owner decision D6), counsel on [spike 0005](spikes/0005-live-racing-patent-read.md) §5 Question A, and the five questions. **It does not supersede or relax [ADR 0007](adr/0007-patent-posture.md) D4**: a live race is outside D4 because it replays nothing, and a race with a ghost in it is still D4's. Decides one physics for everyone with a **race-fixed riding position rather than a height-derived frontal area** (D-1, against what #465 notes other platforms do, and the cost is named); a **room that re-simulates and whose position wins**, with the checking rule's shape written into the ADR rather than implemented (D-2 — a deliberate deviation from #465's third acceptance criterion, argued there); **declared weight**, with a video weigh-in refused outright while no prize exists (D-3); **W/kg bands with this project's own plain names** and a results-based rating deferred for want of any results at all (D-4); **no drafting in the first cut**, and `C_D·A`-only when it lands (D-5); and the device keypair as identity, with a **public** room BLOCKED on [#83](https://github.com/openzigs/onyourleft/issues/83) rather than merely wanting it (D-6). **D-7** carries spike 0005's patent constraints in ADR 0007 D2's shape. ⚠️ **Amended 2026-09-22** ([#488](https://github.com/openzigs/onyourleft/issues/488)): the owner answered all six questions, so §"What the owner has not decided" is a record of what was asked rather than a list of what is open, and a reader who remembers **five open questions** is reading the old file. Five answers ratify the body; **Q5 changes D-4** — W/kg bands are **deferred, not shipped**, and with no category the Q3 plausibility flags are the only guard in the first cut. **D-0 loses its counsel block** (Q6, no counsel bought, risk accepted) and **keeps its #7 block**, so nothing may still be built. Q3's four ceilings are written into the amendment with one named individual's performance behind each and a provenance word saying how it was read — **one of the four is first-hand, one is unanchored and marked so, and the 1 h ceiling sits about 13 % BELOW the hour-record lead**. |
| 0029 | #378 — camera imagery as its own data class | [Written](adr/0029-camera-imagery-as-a-data-class.md). ⚠️ **Accepted, with four questions explicitly NOT decided and named as the owner's**, in [ADR 0028](adr/0028-racing-fairness.md)'s shape and for [ADR 0007](adr/0007-patent-posture.md)'s reason: every Phase B and Phase C issue on [#377](https://github.com/openzigs/onyourleft/issues/377) is blocked on it, and an ADR a reader is told not to rely on cannot block anything. Its **D-0** is why an Accepted status cannot start any work. **It has its own threat model and does not restate [ADR 0004](adr/0004-privacy-and-location.md)'s** — #378 forbids relabelling that ADR's rows, on the ground that a photograph of a rider in their home is a materially more sensitive class than a coordinate, so the eleven rows are **paths a frame could take** (storage, a cache, a log, an error message, a TLS terminator, EXIF, a bystander, a shared device, a vendor's retention, an export handed on, a shared activity file) rather than adversaries reading a published page, and two of them are answered **"No"** in terms. It **extends** ADR 0004's decision D to a second channel: an error message, a log line, a toast or a crash report may never carry a frame, a crop, a thumbnail **or a path to one** (D-8), which binds harder than the coordinate rule because ADR 0004 D's own justification for keeping every other value does not transfer. Decides **discarded after analysis** with a per-ride keep the rider turns on each time (D-2, the narrower of #377's two options, and widening it is the owner's); the account export carries a kept frame and `accountManifest` names "a photograph of you" in the *what an activity file cannot carry* list, while a shared activity file never carries one at all (D-3); `ERASE_REMOVES` gains the frame **and everything derived from one**, and `ERASE_CANNOT_REACH` gains two honest lines about the copies another machine holds (D-4); a **sentence** for a bystander and **no blur**, with the second model and its missed-detection error mode named as the whole of the argument (D-5); and LAN-first transport with ⚠️ **Cloudflare Tunnel rejected by name** rather than by property, because it terminates TLS at its edge and a rule saying *"avoid proxies that terminate TLS"* is one nobody can check against a vendor page (D-6). Its sharpest engineering finding is **D-9**: `apps/web/src/privacy/boundaries.ts`'s `coordinatesIn` walks a JavaScript structure and **cannot see inside a `Blob`**, so a departing boundary declared over a payload holding a JPEG is green for a reason unrelated to the EXIF GPS tag inside it — the metadata strip is therefore at **capture**, not at the boundary. The consent wording for both D-5 and D-7 is **quoted verbatim** so Phase B implements a sentence somebody ruled on. **D-11** is the answer to the threat model's shared-device row and it refuses to invent an access control: there is no sign-in and **one** athlete per device (`local-athlete.ts`, owner decision D6), the store's athlete scoping is a query-correctness boundary and not an authenticator, so what is decided instead is that a kept frame is **never on a screen somebody who did not take it would meet by accident** — no thumbnail on a library row, no filmstrip, no default render, reached only from the report the rider opens. It says plainly that this defends the accidental case and not a person who is looking. ⚠️ **Amended 2026-09-23** ([#495](https://github.com/openzigs/onyourleft/issues/495)): the owner answered all four questions, so §"What the owner has not decided" is a record of what was asked rather than a list of what is open, and a reader who remembers **four open questions** is reading the old file. **Q2 and Q3 ratify D-2 and D-5 unchanged**; **Q1 amends the no-network promise** to *"no network except a local endpoint the rider configured and switched on"* — narrow, and the amendment names the ONE thing it does not cover on its face, **D-7's hosted model**, which is a question put back to the owner rather than answered. The three artefacts that move with it — the gate, `docs/privacy-policy.md` and `data-safety.ts` — **move together or not at all, and this amendment moves none of them.** **Q4** puts the camera on a second phone side-on at hip height, which is the placement D-5 itself names as the larger bystander chance: the quoted sentence is unchanged and its second limb — *"or leave the camera off"* — becomes the operative one, and the live indicator is now on a device across the room from the rider. D-0 keeps its no-camera-code block and gains a new one, [spike 0008](spikes/0008-eu-uk-medical-device-read.md). |
| 0030 | #379 — what the app may say about a rider's body | [Written](adr/0030-what-the-app-may-say-about-a-body.md). ⚠️ **Accepted, with two questions left to the owner**, in [ADR 0028](adr/0028-racing-fairness.md)'s shape. Its output is a **normative table of ten claim shapes whose rows are rules rather than examples**, so a sentence nobody anticipated can still be judged by a reviewer who was not in the discussion — the failure it prevents is a wording line kept as a habit. ⚠️ **It records a correction in [ADR 0007](adr/0007-patent-posture.md) D7's shape**: the sentence *"What matters most is not the technology itself but the claims made about what the product does"*, quoted as FDA guidance by both #377 and #379, **does not appear in the January 6, 2026 document**, which was read first-hand on 2026-09-22 — so it is quoted nowhere here and the intended-use framing at §III is what every decision rests on instead. The substance the primary read bought is the revision's **new non-invasive-sensing framework**, whose sixth condition (*"do not include values that mimic those used clinically unless validated"*) makes **D-3** — no absolute joint angle, ever — a rule with **two independent reasons**, only one of them accuracy: [#385](https://github.com/openzigs/onyourleft/issues/385) can therefore never unlock a number, and saying so before the spike runs is the point. **D-4** bans the frontal plane as a **word and an annotated picture** as well as a number, because a 2D knee abduction read −22° where 3D read −2.3° on the same landing and the soft verbal form carries no visible uncertainty at all. **D-6** permits a literature range only as cited prose and forbids placing the rider against it — the shape that looks compliant and is worse. **D-5**'s refusal to recommend equipment is also what keeps the feature outside US 12,499,571's independent claims ([spike 0006](spikes/0006-camera-bike-fit-patent-read.md)), which is the ideal design-around shape: nobody has to remember the patent reason for it to hold. **D-7** is the live coach's silence rule in `erg-safety.ts`'s shape, six conditions, silence never explained. **D-8** says plainly which two rules a source scan can check and that a green build is therefore **not** evidence the ADR was followed. ⚠️ **Amended 2026-09-23** ([#495](https://github.com/openzigs/onyourleft/issues/495)): the owner answered both questions and **Q1 went the WIDER way, against the body's chosen narrow reading** — the product claims a **fitness benefit**, so the six non-invasive-sensing conditions become obligations to satisfy rather than a framing to avoid, and the permitted wellness vocabulary is available. ⚠️ **Not one measurement rule loosens**: D-3, D-4, R1, R2, D-6 and D-7 stand exactly as written, and the amendment argues that the wider claim **raises** the cost of eroding them, because the general-wellness carve-out is conditional on all six conditions holding at once. Lawyer **Question A is retired** — its premise was a product that makes no claim. **Q2 makes the EU/UK read a GATE on camera code**, which is [spike 0008](spikes/0008-eu-uk-medical-device-read.md); a spike decides nothing, so what clears the gate is the owner reading it. D-0 keeps [#385](https://github.com/openzigs/onyourleft/issues/385). |
| 0031 | #380 — model licences, committed and hosted | [Written](adr/0031-model-licences-and-the-hosted-model-hole.md). The **only** one of #377's four Phase A documents that leaves nothing to the owner. **D-1** records that committed weights are a solved problem — [#339](https://github.com/openzigs/onyourleft/issues/339)'s `ASSETS.toml` discovery walks for binaries by **content**, so a `.tflite`, `.onnx`, `.task`, `.safetensors` or `.gguf` is inside `ASSET001`–`ASSET007` the day it lands with no edit to the checker — and #328's *"`DEP001` will not catch them because they are not a dependency"* is superseded by a comment pointing here. The real subject is the hole: **every licence gate in this repository is built on the lockfile or the working tree, and a hosted model is in neither** (D-3). ⚠️ **Neither [ADR 0015](adr/0015-dependency-licences.md)'s nor [ADR 0023](adr/0023-cc-by-assets-and-attribution.md)'s list is widened, and that is the decision**: every admissible class is already in them and every refused one fails `ASSET004`'s fail-closed branch, so widening a list to name a licence that must be refused would be the opposite of what fail-closed is for. **D-4** is the genuinely hard ruling — bring-your-own-key is **permitted**, and what makes it a rider's relationship rather than this project's is that the client ships **no vendor name, no list, no default endpoint and no vendor-specific request shaping**, which is a design consequence of targeting the OpenAI-compatible shape a local Ollama already serves. **D-5** refuses **Kimi K3 by name** with its §2 and §3 quoted from the licence **file** read first-hand on 2026-09-22 — and records the two clauses that cut in its favour (§2's MaaS carve-out for embedded end-user products, §4(a)'s internal-use exemption) rather than only the ones that do not. **D-7 deliberately writes no script rule**: there is no committed weights file and no hosted call, so a rule would pass vacuously from the day it landed — the *"guard that cannot fire"* shape, and worse than usual because a vacuous **licence** check reads as a licence check performed. It names the two triggers that make one owed instead. **D-8** is the one new obligation: a **quantised** weights file is a DERIVED asset under [ADR 0026](adr/0026-realistic-game-world.md) D-5, so `ASSET007`'s `input`, `inputsha256`, `script` and `tool` all apply — and quantising a Llama 4 release still produces a Llama-4-licensed file, because conversion is not laundering. |
| 0032 | #248 — external data for the game world | [Written](adr/0032-external-data-for-the-game-world.md). ⚠️ This table had no row for it until #527, although the index above had one. That is the same gap #431 found for 0024 and 0025. |
| 0033 | #527 — the side-camera link | [Written](adr/0033-side-camera-link.md), 2026-09-25. **Accepted, with the transport conditional on a measurement** ([#532](https://github.com/openzigs/onyourleft/issues/532)) and all three of its outcomes decided, so the result is recorded by an appended amendment rather than a new ADR. **It supersedes four sentences in three ADRs, each narrowly**, and each of those ADRs gains an amendment pointing here. ⚠️ **ADR 0029 D-5 is deliberately NOT superseded**: the 30-second camera adds a sentence beside D-5's and does not reverse any part of it. ⚠️ **It records a finding rather than fixing it**: `no-network.test.ts` does not match `RTCPeerConnection`, so the gate under the privacy policy cannot see the primitive this ADR permits. D-9 sets the order in which #529 must fix that. |
| 0034 | #673 — adopting Lucide for icons | [Written](adr/0034-lucide-icons.md), 2026-09-29, in bundle [#857](https://github.com/openzigs/onyourleft/issues/857). ⚠️ It was **reserved** from 2026-09-28, when #796 left it alone rather than race it; a reviewer who remembers this row saying *"Reserved, not written"* is reading the old file. |
| 0035 | #796 — a ride write-up written by the rider's own model | [Written](adr/0035-model-written-ride-write-ups.md), 2026-09-28. **Accepted on the owner's rulings on #795 and #796**, which it quotes verbatim, and it records the owner **accepting** the risk [spike 0008](spikes/0008-eu-uk-medical-device-read.md) §4.3 describes rather than concluding the product is outside it. ⚠️ **It supersedes for text a MODEL writes and for nothing else**: every rule of ADR 0030 still binds app-authored text, and `side-report.ts` and its wording are unchanged. ADR 0030 and ADR 0033 each gained an amendment pointing here. ⚠️ **The hosted consent wording it quotes is NOT pre-filed as an ADR 0029 amendment**: that lands with [#803](https://github.com/openzigs/onyourleft/issues/803). |
| 0036 | #762 — a full self-hostable instance server now | [Written](adr/0036-a-self-hostable-instance-server-now.md), 2026-09-29. ⚠️ **0036 to 0039 were reserved together, in the one pull request that wrote all four** (bundle [#825](https://github.com/openzigs/onyourleft/issues/825)), so four branches could not race for "the next free number" — the collision `docs/agents/conventions.md` §7 records twice. 0034 was left alone for #673. |
| 0037 | #763 — the instance's runtime, hosting, database and transport | [Written](adr/0037-instance-runtime-hosting-and-transport.md), 2026-09-29, in the same pull request as 0036. |
| 0038 | #764 — drafting in the first multiplayer release | [Written](adr/0038-drafting-in-the-first-multiplayer-release.md), 2026-09-29, in the same pull request as 0036. |
| 0039 | #765 — racing another rider's ghost, on consent | [Written](adr/0039-racing-another-riders-ghost-on-consent.md), 2026-09-29, in the same pull request as 0036. |
| 0040 | #834 — a history index on the rider's instance for the AI analysis | [Written](adr/0040-a-history-index-on-the-riders-instance.md), 2026-09-29. ADR 0031, ADR 0035 and ADR 0036 each gained an appended amendment in the same pull request. |
| 0041 | #936 — Motion for the menus' animation | [Written](adr/0041-motion-for-menu-animation.md), 2026-09-30. It admits a dependency that #945 installs. |
| 0042 | #950 — Tailwind CSS v4 and Radix Primitives over the tokens | [Written](adr/0042-tailwind-and-radix-over-the-tokens.md), 2026-09-30. ADR 0005 gained an appended amendment in the same pull request. |
| 0043 | #991 — the SIL Open Font License for a bundled display face, and the face | [Written](adr/0043-ofl-display-typeface.md), 2026-10-02. Phase 2 of #935, on the owner's ruling to record an ADR. |
| 0044 | #1058 — a live view and a pressed snapshot on the side-camera path, superseding ADR 0033 D-6 | [Written](adr/0044-side-camera-live-view-and-snapshot.md), 2026-10-04, **Proposed** until the owner accepts it. Reserved by the epic [#1055](https://github.com/openzigs/onyourleft/issues/1055) with 0045. ADR 0033 gained an appended amendment in the same pull request. |
| 0045 | #1059 — fit from one side camera, superseding ADR 0030 D-3 and D-5 inside the patent and wellness limits | [Written](adr/0045-fit-from-one-side-camera.md), 2026-10-04, **approved by the owner the same day** (*"Approve"*). Reserved by the epic [#1055](https://github.com/openzigs/onyourleft/issues/1055) with 0044. ADR 0030 gained an appended amendment in the same pull request. |
| 0046 | #1093 — AI analysis runs only on the rider's instance, as a tool-calling agent | [Written](adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md), 2026-10-04, **accepted by the owner on 2026-10-07**, who answered every question it asked and posted the first-person relicence consent on #1093 that day. ADR 0029, 0031, 0033, 0035, 0036, 0037 and 0040 each gained an appended amendment in the same pull request. It took 0046 rather than 0044 because 0044 and 0045 were already claimed by #1058 and #1059 (the epic #1055). |
| 0047 | #1179 — end-to-end encryption between the app and its instance | [Written](adr/0047-end-to-end-encryption-between-the-app-and-its-instance.md), 2026-10-08, and **accepted by the owner on 2026-10-08**. No existing ADR was amended in the same pull request or at its acceptance. |
| 0048 | #1233 — workouts that change during the ride: a heart-rate hold on the device, and re-plans an instance agent may only propose | [Written](adr/0048-workouts-that-change-during-the-ride.md), 2026-10-09, **accepted on the owner's rulings of 2026-10-09**. Reserved by #1233's title. ADR 0017, ADR 0030 and ADR 0046 each gained an appended amendment in the same pull request. |
| 0049 | #1275 — more open asset sources for the realistic world, and what "AI-generated" means | [Written](adr/0049-open-asset-sources-for-the-realistic-world.md), 2026-10-11, **accepted on the owner's ruling on #1275**. Taken as the next free number; no open issue or pull request named it. ADR 0026 gained an appended amendment in the same pull request. |
| 0050 | #1106 — side-camera pictures to the rider's instance, sealed, superseding ADR 0029 D-6 and D-7, ADR 0047 D-14 Q4 and ADR 0046 D-1 for that one payload | [Written](adr/0050-side-camera-pictures-to-the-riders-instance-sealed.md), 2026-10-12, **accepted on the owner's decisions of 2026-10-12 on #1106**. Taken as the next free number; no open issue or pull request named it. Drafted first as amendments, which never merged. ADR 0029, 0033, 0046 and 0047 each gained one appended pointer in the same pull request. |
| 0051 | #1347 — live race standings, superseding ADR 0028 D-7.7 and ADR 0007 D4's ranked-leaderboard line for live racers | [Written](adr/0051-live-race-standings.md), 2026-10-14, **accepted on the owner's ruling of 2026-10-14 on #1347**. Taken as the next free number; no open issue or pull request named it. ADR 0028 and ADR 0007 each gained one appended entry in the same pull request. |
| 0052 | #1122 — the phone's tilt on the side-camera link (widening ADR 0033 D-3) and ADR 0044's acceptance | [Written](adr/0052-the-phones-tilt-on-the-side-camera-link-and-adr-0044-accepted.md), 2026-10-16, **accepted on the owner's rulings of 2026-10-03 and 2026-10-04**. Taken as the next free number; no open issue or pull request named it. ADR 0033, ADR 0044 and ADR 0045 each gained one appended entry in the same pull request. |
| 0053 | #1320 — the FIT lap mark, a developer field of this client's own, as a permanent format | [Written](adr/0053-the-fit-lap-mark-a-developer-field-of-our-own.md), 2026-10-21, **accepted on the owner's ruling of 2026-10-21 on #1520**. Taken as the next free number; no open issue or pull request named it. No existing ADR was amended: the ruling asked for an ADR 0006 amendment, and an ADR 0013 amendment records only a fact that has become false. |
| 0054 | #1538 — towns from real map data, superseding ADR 0032 D-1 in part and succeeding ADR 0012 for an ODbL store | [Written](adr/0054-towns-from-real-map-data.md), 2026-10-21, **Accepted** that day. Taken as the next free number; no open issue or pull request named it. ADR 0032 and ADR 0012 gained their appended pointers in the pull request that accepted it. |
| 0055 | #1631 — `places` kind and rank from the corridor tiles already read, never a name, superseding ADR 0054 D-2.2 in part | [Written](adr/0055-place-kinds-and-ranks-from-the-corridor-never-a-name.md), 2026-10-24, **Accepted** 2026-10-25 on #1631. Claimed by #1631 when it was filed; no other open issue or pull request named it. ADR 0054 gained its appended pointer in the pull request that wrote it. |
| 0056 | #1644 — the demo's shipped map under ODbL 1.0, superseding ADR 0054 D-1 item 2 and D-3.5 in part for the demo build | [Written](adr/0056-the-demos-shipped-map-under-odbl.md), 2026-10-24, **Accepted** 2026-10-25 on #1644. Taken as the next free number after 0055, which the open issue [#1631](https://github.com/openzigs/onyourleft/issues/1631) claims by its title; no open issue or pull request named 0056. ADR 0054 and ADR 0012 gained their appended pointers in the same pull request. |
| 0057 | #1748 — store fees the publisher pays are outside ADR 0036 D-7 | [Written](adr/0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md), 2026-11-26, **Proposed**, and **Accepted** as written by the owner the same day on its pull request #3330 (its D-3 list and the `CLAUDE.md` §1 qualifier). It took the number #1748's title claimed, which #1804 had recorded here. 0058 stays reserved for #1752. ADR 0036 gained one dated `## Amendments` pointer. |
| 0058 | #1752 — on iOS the camera screens detect screen capture and blank the picture | [Written](adr/0058-on-ios-the-camera-screens-detect-screen-capture-and-blank-the-picture.md), 2026-11-26, **Proposed**, and **Accepted** by the owner the same day on its pull request #3316, with its rider wording and every recommendation for Q1 to Q3. It took the number #1752's title claimed, which #1804 had recorded here. 0057 is ADR 0057 (#1748), the row above. ADR 0044 gained one dated `## Amendments` pointer. |
| 0059 | #1804 — Delivery, a parcel-round game mode: its own expression, no game event reaches the trainer, its own draw-call ceiling, no stored targets, and the touch lock kept whole | [Written](adr/0059-delivery-a-parcel-round-game-mode.md), 2026-10-28, and **accepted by the owner the same day**. Taken as the next free number after 0057 and 0058, which #1748 and #1752 claim by their titles; no open pull request named 0059, and #1787 and #1788 name it only as "the next free number today". No existing ADR was amended. |
| 0060 | #1895 — the lap race: its own expression, no game event reaches the trainer, effort distance and a bounded race offset, bots, and its own draw-call ceiling | [Written](adr/0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md), 2026-10-30, and **accepted by the owner the same day**, with every D-14 recommendation as written. Taken as the next free number after 0059; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request named 0060. No existing ADR was amended. |
| 0061 | #1960 — lap-race bots: a course-only energy plan, never another racer | [Written](adr/0061-lap-race-bots-a-course-only-energy-plan-never-another-racer.md), 2026-11-01, **Accepted** the same day on the owner's [ruling](https://github.com/openzigs/onyourleft/pull/1984#issuecomment-6557317199) on #1984. Taken as the next free number after 0060, on the owner's ruling of 2026-11-01 on #1977; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request or issue named 0061. ADR 0060 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0062 | #1557 — we build our own basemap archive from OpenStreetMap, superseding ADR 0010 D-1's *Generation* row | [Written](adr/0062-we-build-our-own-basemap-archive-from-openstreetmap.md), 2026-11-01, **Accepted** the same day on the owner's [ruling](https://github.com/openzigs/onyourleft/pull/1991#issuecomment-6562146716) on #1991 that it be a new ADR rather than an amendment. Taken as the next free number after 0061; 0057 and 0058 stay claimed by #1748 and #1752, and no other open pull request or issue named 0062. ADR 0010 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0063 | #2036 — the design system direction, Hi-Vis: the palette in both themes, dark first with ride and HUD screens dark, a surface-step floor, the grey-to-purple zone ramp always numbered and named, Barlow 600 and tabular numerals, the 200 ms cap kept, menu music on by default, and no new runtime UI dependency | [Written](adr/0063-the-design-system-direction-hi-vis.md), 2026-11-03, **Accepted** by the owner on 2026-11-04, on the owner's [choice of direction A](https://github.com/openzigs/onyourleft/issues/2035#issuecomment-6619125271) on #2035 and the rulings of that day on #2030 and #2032. Taken as the next free number after 0062, which #2036 named by its title; 0057 and 0058 stay claimed by #1748 and #1752. It supersedes no ADR: it replaces the HUD's light pin from the review of #744 and, for music only, epic #935's principle 5. ADR 0043 gained its first `## Amendments` section, one dated entry pointing here (ADR 0013); its body is unchanged. |
| 0064 | #2293 — built-in lap-race circuits: short loops drawn on the project's own basemap, committed and shipped in the app under ODbL 1.0, for solo bot races only | [Written](adr/0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md), 2026-11-06, **Accepted** the same day on the owner's [ruling](https://github.com/openzigs/onyourleft/pull/2297#issuecomment-6700261818) on #2297, after the owner's ruling of that day on #2293. Taken as the next free number after 0063; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request or issue named 0064. Written as an ADR rather than the amendment the issue named, because ADR 0013 D-3 sends a reversed decision to a new ADR. ADR 0032, ADR 0054 and ADR 0012 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are unchanged. |
| 0065 | #2360 — built-in Delivery levels: short town rounds with their houses baked in, committed and shipped in the app under ODbL 1.0, solo only, with their obstacle roster | [Written](adr/0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md), 2026-11-08, **Accepted** the same day on the owner's [ruling](https://github.com/openzigs/onyourleft/pull/2371#issuecomment-6723843813) on #2371, after the owner's rulings of that day on #2359 and answers on #2360. Taken as the next free number after 0064; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request named 0065. Written as an ADR rather than an amendment to ADR 0064, because ADR 0013 D-3 sends a changed decision to a new ADR. ADR 0064, ADR 0032, ADR 0054, ADR 0056 and ADR 0012 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are unchanged. |
| 0066 | #2424 — the bot pacer and the rider's own ghost give a draft in a solo ride and take none, superseding the first sentence of ADR 0038 D-5's "Out" bullet for those two | [Written](adr/0066-the-bot-pacer-and-the-riders-own-ghost-give-a-draft-in-a-solo-ride.md), 2026-11-10, **Accepted** for what the owner's [ruling of 2026-11-09](https://github.com/openzigs/onyourleft/issues/2421#issuecomment-6755764419) on the epic #2421 answers; its author's recommendations are Proposed until the owner confirms them (its D-9). Taken as the next free number after 0065; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request or issue named 0066. Lap-race bots and the cross-rider ghost stay undrafted. ADR 0038 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0067 | #2457 — lap-race bots race with a strategy that reads the race, superseding ADR 0060 D-9 and ADR 0061's course-only rule | [Written](adr/0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md), 2026-11-11, **Accepted** the same day, on the owner's [ruling of 2026-11-10](https://github.com/openzigs/onyourleft/issues/2455#issuecomment-6782129845) on #2455 and the owner's [ruling of 2026-11-11](https://github.com/openzigs/onyourleft/pull/2476#issuecomment-6803711920) on its D-8. Taken as the next free number after 0066; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request named 0067. ADR 0038, ADR 0060, ADR 0061 and ADR 0066 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are unchanged. |
| 0068 | #2513 — a Delivery round holds the realistic world's floor, superseding ADR 0026 D-3's step out of realism while a round runs | [Written](adr/0068-a-delivery-round-holds-the-realistic-worlds-floor.md), 2026-11-12, **Accepted** the same day, on the owner's [ruling of 2026-11-12](https://github.com/openzigs/onyourleft/pull/2530#issuecomment-6828858146) on #2530. Taken as the next free number after 0067; 0057 and 0058 stay claimed by #1748 and #1752. ADR 0026 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0069 | #2640 — the instance's own admin pages: a browser sign-in for the owner and a TLS-only admin channel, superseding in part the 2026-11-14 ruling on #2601 and ADR 0047 D-7, D-8 and D-11 | [Written](adr/0069-the-instances-own-admin-pages-and-a-tls-only-admin-channel.md), 2026-11-15, **Proposed**, on the owner's rulings of 2026-11-15 on #2601, #2639 and #2646. Taken as the next free number after 0068, claimed by #2640's title; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request named 0069. ADR 0047 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0070 | #2684 — houses on inferred built-up land in a suburb mapped only by its streets, superseding ADR 0054 D-5.1 in part | [Written](adr/0070-houses-on-inferred-built-up-land-in-a-suburb-mapped-only-by-its-streets.md), 2026-11-15, **Proposed**, on the owner's ruling of 2026-11-15 on #2684, and **Accepted** by the owner on 2026-11-17 on #2694. Taken as the next free number after 0069; 0057 and 0058 stay claimed by #1748 and #1752, and no open pull request or issue named 0070. It stayed claimed in the open pull request [#2694](https://github.com/openzigs/onyourleft/pull/2694) while 0071 to 0074 reached `main`. ADR 0054 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0071 | #2707 — model-chosen lap-race bot tactics during a ride, superseding in part ADR 0067 D-6.2 and ADR 0046 D-7 and D-9 | [Written](adr/0071-model-chosen-lap-race-bot-tactics-during-a-ride.md), 2026-11-16, **Proposed**, on the owner's ruling of 2026-11-16 on the epic #2706. Claimed by #2707's title; it skipped 0070, claimed by #2684 (open pull request #2694); 0057 and 0058 stay claimed by #1748 and #1752. ADR 0046 and ADR 0067 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are unchanged. |
| 0072 | #2712 — a model directs the bot pacer during a ride, superseding #92 criterion 6, ADR 0066 D-1.1's second half, ADR 0071 D-2 and D-1.1's "one place", and ADR 0046 D-7 for an AI-pacer ride | [Written](adr/0072-a-model-directs-the-bot-pacer-during-a-ride.md), 2026-11-16, **Accepted** by the owner on #2723, on the owner's ruling of that day on #2712. Claimed by #2712's lane note. ADR 0066, ADR 0071 and ADR 0046 each gained one dated `## Amendments` entry in the same pull request. |
| 0073 | #2720 — AI bots race with strategy freedom inside the body's limits, superseding in part ADR 0071 D-3.6 | [Written](adr/0073-ai-bots-race-with-strategy-freedom-inside-the-bodys-limits.md), 2026-11-16, **Accepted** by the owner on #2721, on the owner's ruling of 2026-11-16 on the epic #2706. Claimed by #2720's title; it skipped 0072, claimed by #2712; 0057 and 0058 stay claimed by #1748 and #1752, and 0070 by #2684. ADR 0071 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0074 | #2710 — a sprint instinct behind the model's moves, superseding in part ADR 0073 D-3.5 | [Written](adr/0074-a-sprint-instinct-behind-the-models-moves.md), 2026-11-16, **Accepted** the same day on the owner's ruling on #2724, in #2710's pull request #2724. Taken as the next free number; no open issue or pull request named it. ADR 0073 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0075 | #2600 — the ride controls fade slower than the menus' motion cap, superseding in part ADR 0041 D-3 and D-5 and ADR 0063 D-7 | [Written](adr/0075-the-ride-controls-fade-slower-than-the-menus-motion-cap.md), 2026-11-17, **Proposed**, on the owner's report of that day from the tablet on #2600. It skipped 0074, which #2710 took in #2724 (merged first); 0057 and 0058 stay claimed by #1748 and #1752, 0070 by #2684 and 0072 by #2712. |
| 0076 | #2759 — AI bots race with bodies that fit their style and a spread of strength, superseding in part ADR 0071 D-1.3, ADR 0073 D-2.5 and D-5.1, and ADR 0067 D-1.3 | [Written](adr/0076-ai-bots-race-with-bodies-that-fit-their-style-and-a-spread-of-strength.md), 2026-11-17, **Proposed**, on the owner's ruling of that day on #2759. Written as 0075 and renumbered the same day: it skipped 0075, #2600's in #2670. ADR 0067, ADR 0071 and ADR 0073 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are unchanged. |
| 0077 | #2760 — the AI pacer's line may name a cadence or power target, superseding in part ADR 0072 D-4.2 and R-4 | [Written](adr/0077-the-ai-pacers-line-may-name-a-cadence-or-power-target.md), 2026-11-17, **Accepted** the same day on the owner's ruling, in #2760's pull request #2762. It skipped 0074 (ADR 0074, #2710), 0075 (#2670) and 0076 (#2767). ADR 0072 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0078 | #2777 — a floor under the AI pacer's intent, superseding in part ADR 0072 D-2 and D-5.1 | [Written](adr/0078-a-floor-under-the-ai-pacers-intent.md), 2026-11-17, **Proposed** for the owner's answer to its R-1, in #2777's pull request, stacked on #2762. Taken as the next free number. ADR 0072 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0079 | #2790 — remote access without a domain, and whether LAN-only use is allowed | [Written](adr/0079-remote-access-without-a-domain-and-no-lan-only-http.md), 2026-11-18, **Accepted** the same day by the owner on #2806, on the owner's ruling of 2026-10-27 on #15 and the lane note of 2026-11-18 on #2790. Claimed by #2790's title, and recorded as reserved for #2790 by the pull request #2795 (#2780), which writes 0080. It skipped 0078, which the open pull request #2793 (#2777) writes; 0075 to 0077 stay claimed by #2670, #2767 and #2762, and 0057 and 0058 by #1748 and #1752. It supersedes nothing, and no ADR gained an amendment. |
| 0080 | #2780 — first-run setup and the owner's claim on the loopback listener, superseding in part ADR 0069 D-5 and D-1, ADR 0046 D-9 Q9 and the 2026-11-14 ruling on #2601 about the registration mode | [Written](adr/0080-first-run-setup-and-owner-claim-on-the-loopback-listener.md), 2026-11-17, **Proposed**, on the owner's ruling of that day on the epic #2779. #2780's title named 0078, which the open pull request #2793 had written; 0079 is claimed by #2790's title. ADR 0046, ADR 0047 and ADR 0069 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are unchanged. |
| 0081 | #2836 — the AI bots asked about one at a time from a menu the device makes, with the model's `sit-in` as no opinion, superseding in part ADR 0071 D-3, D-4.4 and D-7, ADR 0073 D-3, D-4 and D-5, ADR 0074 D-1 and D-2 and ADR 0076 D-11 | [Written](adr/0081-ai-bots-asked-one-at-a-time-from-a-menu-and-sit-in-is-no-opinion.md), 2026-11-18, Proposed on the owner's ruling of that day on #2836, in #2836's pull request, and **Accepted** on 2026-11-19 on the owner's answers to its D-8 (its D-9). Taken as the next free number, which #2835's lane left to it when it took 0083 in the open pull request #2864. ADR 0071, ADR 0073, ADR 0074 and ADR 0076 each gained one dated `## Amendments` entry pointing here (ADR 0013); no body is edited. |
| 0082 | #2794 — the AI pacer paces the terrain with the rider on its wheel, superseding in part ADR 0072 D-2 | [Written](adr/0082-the-ai-pacer-paces-the-terrain-with-the-rider-on-its-wheel.md), 2026-11-18, **Accepted** the same day on the owner's *"Yes to pacer rule"*, in #2794's pull request #2802, stacked on #2793. It skipped 0079 (ADR 0079, #2790) and 0080 (ADR 0080, #2780), both written, and 0081, which no issue or pull request claims. ADR 0072 and ADR 0078 each gained one dated `## Amendments` entry pointing here (ADR 0013); neither body is edited. |
| 0083 | #2835 — the device decides the AI pacer's intent and the model writes the line, superseding in part ADR 0072, ADR 0078 and ADR 0082 | [Written](adr/0083-the-device-decides-the-ai-pacers-intent-and-the-model-writes-the-line.md), 2026-11-18, on the owner's ruling of that day on #2835, and **Accepted** on 2026-11-19 on the owner's answers to its D-9 (its D-10, on #2864). It skipped 0081 on purpose, leaving it to #2836, which runs beside it. ADR 0072, ADR 0078 and ADR 0082 each gained one dated `## Amendments` entry pointing here (ADR 0013); no body is edited. |
| 0084 | #2856 — a scan of the instance's code agreed to in place by a narrower agreement, superseding in part ADR 0033 D-4 and ADR 0029 D-5 | [Written](adr/0084-a-scan-of-the-instances-code-is-agreed-to-in-place-by-a-narrower-agreement.md), 2026-11-19, **Accepted** the same day on the owner's rulings on #2856's pull request #2863. It skipped 0081, then claimed by #2836's lane, and 0083, which the open pull request #2864 (#2835) writes. ADR 0033 and ADR 0029 each gained one dated `## Amendments` entry pointing here (ADR 0013); neither body is edited. |
| 0085 | #2847 — GGBotNet's PSX Style Cars for the realistic world's cars, superseding in part ADR 0049 D-10's In table | [Written](adr/0085-ggbotnets-psx-style-cars-for-the-realistic-worlds-cars.md), 2026-11-19, **Accepted** on the owner's rulings of 2026-11-18 and 2026-11-19 on #2847, in its pull request #2872, stacked on #2844. It took 0085 on the ADR number note of 2026-11-19 on #2847, skipping 0081 (#2836, open pull request #2873), 0083 (open pull request #2864) and 0084 (open pull request #2863); it was first written as 0081 and renumbered on review. ADR 0049 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0086 | #2869 — the setup wizard recommends one AI model, superseding in part ADR 0046's 2026-11-14 entry, point 8, and ADR 0031 D-4 condition 2, for that step only | [Written](adr/0086-the-setup-wizard-recommends-one-ai-model.md), 2026-11-19, **Proposed**, on the owner's ruling of that day on #2869. It skipped 0081, 0083, 0084 and 0085, which the open pull requests #2873, #2864, #2863 and #2872 write. ADR 0046 and ADR 0031 each gained one dated `## Amendments` entry pointing here (ADR 0013); neither body is edited. |
| 0087 | #2885 — the open-world ride's ground and grade from real heights, superseding in part ADR 0032 D-3 and D-1's Mapterhorn row, and ADR 0054 D-1's two rows that keep them, for open-world rides only | [Written](adr/0087-the-open-world-rides-ground-and-grade-come-from-real-heights.md), 2026-11-19, on the owner's ruling Q7 of that day on the epic #2880, **Accepted** 2026-11-20 by the owner on #2948, at the number the owner's lane note reserved. ADR 0032 and ADR 0054 each gained one dated `## Amendments` entry pointing here (ADR 0013); neither body is edited. |
| 0088 | #2887 — junction choice in an open-world ride as a discrete press, apart from lane steering, that cannot reach the trainer, beside ADR 0060 D-6.3 | [Written](adr/0088-junction-choice-is-a-discrete-press-that-cannot-reach-the-trainer.md), 2026-11-19, on the owner's rulings of that day on the epic #2880 and on #2883, **Accepted** 2026-11-20 by the owner on #2953, at the number the owner's lane note reserved. It supersedes nothing, so no ADR gained an amendment entry. |
| 0089 | #2888 — the fixed chase camera in an open-world ride, following the rolling route through a junction turn and a U-turn, superseding in part ADR 0008 D-5 for open-world rides only | [Written](adr/0089-the-chase-camera-follows-the-rolling-route-in-an-open-world-ride.md), 2026-11-19, on the owner's rulings of that day on the epic #2880, **Accepted** 2026-11-20 by the owner on #2956, at the number the owner's lane note reserved. A new ADR rather than an amendment, by ADR 0013 D-3. ADR 0008 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is not edited. |
| 0090 | #2884 — the open-world ride's streamed map reads, ridden-block cache and privacy zones, superseding in part ADR 0054 D-2.3, D-2.4, D-4, D-6.2's range-to-zone tests and D-6.3, and extending D-3, for open-world rides only | [Written](adr/0090-the-open-world-ride-streams-its-map-in-fixed-grid-blocks.md), 2026-11-19, on the owner's rulings of that day on the epic #2880, and **Accepted** 2026-11-20 by the owner on #2942. The owner reserved 0086 for #2884 and 0087 to 0089 for #2885, #2887 and #2888; 0086 was already ADR 0086 (#2869), so #2884 took 0090. ADR 0054 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is not edited. |
| 0091 | #2886 — the open-world ride's street graph is built from our z15 basemap tiles, to follow streets and never to plan a route, extending ADR 0054 D-2.2's `roads` fields for open-world rides only | [Written](adr/0091-the-open-world-street-graph-is-built-from-our-z15-tiles.md), 2026-11-19, on the owner's ruling Q3 of that day on the epic #2880, **Accepted** 2026-11-20 by the owner on #2951. The owner reserved 0090 for #2886; the open pull request #2942 wrote 0090 for #2884 that day, so #2886 took 0091. ADR 0054 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is not edited. |
| 0092 | #2835 — the AI pacer's start riding from the rider's own effort, below the envelope if the rider is, superseding in part ADR 0072 D-2.2 and ADR 0083 D-3.1 and D-7 | [Written](adr/0092-the-ai-pacers-start-rides-from-the-riders-own-effort-below-the-envelope.md), 2026-11-20, **Accepted** the same day on the owner's ruling on #2864, in #2835's pull request #2864. ADR 0072 and ADR 0083 each gained one dated `## Amendments` entry pointing here (ADR 0013); no body is edited. |
| 0093 | #3010 — side-camera pairing with one scan, a remembered pairing and pairing through the rider's instance, superseding in part ADR 0033 D-1, D-4 and D-8 | [Written](adr/0093-the-side-camera-pairs-with-one-scan-remembers-the-pair-and-may-meet-through-the-instance.md), 2026-11-22, **Accepted** the same day on #3018. 0092 was claimed by the open pull request #2864 and 0094 by the concurrent #3011 lane's #3017, which left 0093 to #3010. ADR 0033 gained one dated `## Amendments` pointer here (ADR 0013); its body is not edited. |
| 0094 | #3011 — a Delivery crash stops the drawn rider, who gets back on and rides on, on a second distance the trainer never reads, superseding in part ADR 0059 D-2.4 and ADR 0065 D-11's second sentence, for Delivery rounds only | [Written](adr/0094-a-delivery-crash-stops-the-drawn-rider-and-nothing-reaches-the-trainer.md), 2026-11-22, **Accepted** the same day on #3017, on the owner's request of the 2026-11-21 tablet session. 0092 is claimed by the open pull request #2864 and 0093 is ADR 0093 (#3010), accepted on #3018. ADR 0059 and ADR 0065 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are not edited. |
| 0095 | #3034 — what a fit-grade side camera may report and use: 1° once measured, a dynamic range beside a reading, the knee's maximum extension, a hosted model on the rider's own key, never a marker, superseding in part ADR 0045 D-3, D-9, P5 and D-5, ADR 0030 D-6 and R10, and ADR 0050 D-1, D-5 and D-7 | [Written](adr/0095-what-a-fit-grade-side-camera-may-report-and-use.md), 2026-11-22, **Accepted** the same day on the owner's answers on #3034, whose lane note named 0095. ADR 0045, ADR 0030 and ADR 0050 each gained one dated `## Amendments` entry pointing here (ADR 0013); their bodies are not edited. |
| 0096 | #3052 — the open world names its streets on the road and in the junction prompt, superseding in part ADR 0054 D-2.2 and D-5.7 and ADR 0091 D-2, for the open-world ride only | [Written](adr/0096-the-open-world-names-its-streets-on-the-road-and-in-the-junction-prompt.md), 2026-11-23, **Accepted** the same day on #3052's pull request #3093. ADR 0054 and ADR 0091 each gained one dated `## Amendments` entry pointing here (ADR 0013); no body is edited. |
| 0098 | #2891 — the ridden-block cache keeps street names on the device, superseding in part ADR 0096 D-1.4 and D-1.2, for the ridden-block store alone | [Written](adr/0098-the-ridden-block-cache-keeps-street-names-on-the-device.md), 2026-11-25, in #2891's pull request #2966, **Accepted** the same day on the owner's ruling there (option (a)). ADR 0096 gained one dated `## Amendments` entry pointing here (ADR 0013); no body is edited. 0097 is claimed by the open pull requests #3149 and #3194. |
| 0101 | #3297 — the AI group ride: the owner's four rulings of 2026-11-26, the mode, the cue list, the patent-risk note and twenty questions put to the owner | [Written](adr/0101-the-ai-group-ride.md), 2026-11-26, **Proposed**, for the owner, in #3297's pull request. 0100 is claimed by the open pull request [#3261](https://github.com/openzigs/onyourleft/pull/3261) for #3245 and 0098 by the open pull request [#2966](https://github.com/openzigs/onyourleft/pull/2966), so #3297 took 0101, the number its title names. It supersedes nothing and no ADR gained an `## Amendments` entry. |
| 0102 | #3436 — optional model touches in the AI group ride: a screened line between rotations and counts for the write-up | [Written](adr/0102-optional-model-touches-in-the-ai-group-ride.md), 2026-11-28, **Accepted** by the owner the same day in #3436's pull request #3459. Taken as the next free number; no open pull request or issue named it, and 0098 stays claimed by the open pull request [#2966](https://github.com/openzigs/onyourleft/pull/2966). It supersedes ADR 0101 D-1.2 in part; ADR 0101's `## Amendments` entry waits for #3438, which builds the line. |
| 0103 | #3429 — crosswind and echelons: no new physics version now, and the pull-off side follows the wind, on spike 0043 | [Written](adr/0103-crosswind-and-echelons-no-new-physics-version-now.md), 2026-11-28, **Accepted** by the owner the same day in #3429's pull request #3463; ADR 0101 gained a dated `## Amendments` pointer. It took 0103 because 0102 was claimed by the pull request [#3459](https://github.com/openzigs/onyourleft/pull/3459) for #3436 |
| 0104 | #3432 — bots and a group line in a room of kind `ride`: who computes what, no-drop with several humans, cues beside voice chat, the trainer rule and gate cases, the patent note and twelve questions put to the owner | [Written](adr/0104-bots-and-a-group-line-in-a-ride-room.md), 2026-11-28, **Accepted** by the owner the same day in #3432's pull request #3464. No open pull request or issue claimed 0104. It supersedes in part ADR 0060 D-8, ADR 0067 D-5.1 and ADR 0028 D-7.2, and the accepting commit appended the dated `## Amendments` pointers its D-8 lists to ADR 0060, 0067, 0028 and 0038. |
| 0105 | #3504 — a project-run hosted instance, as an optional service | [Written](adr/0105-a-project-run-hosted-instance-as-an-optional-service.md), 2026-11-29, **Accepted** by the owner the same day, in the same pull request as 0106. It skipped 0104, which the open pull request [#3464](https://github.com/openzigs/onyourleft/pull/3464) claims for #3432. ADR 0036, 0046 and 0047 each gained a dated `## Amendments` pointer |
| 0106 | #3504 — paying for the hosted service: a fee buys service, never code | [Written](adr/0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md), 2026-11-29, **Accepted** by the owner the same day, in the same pull request as 0105. It supersedes nothing |
| 0107 | #3475 — Quaternius CC0 kits are admitted for the animals in the fields, superseding ADR 0099 D-1 in part | [Written](adr/0107-quaternius-cc0-kits-are-admitted-for-the-animals-in-the-fields.md), 2026-11-29, on the owner's ruling of 2026-11-28 on #3384, and **Accepted** by the owner the same day on #3527. The acceptance asked for 0108, but #3528 had already taken 0108, so the ADR keeps 0107. ADR 0099 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0108 | #3523 — new installs start in the realistic world, superseding ADR 0026 D-3's stylised default | [Written](adr/0108-new-installs-start-in-the-realistic-world.md), 2026-11-29, **Accepted** the same day, on the owner's ruling on #3523. Taken as the next free number after 0106; 0098 and 0104 stay claimed by open pull requests. ADR 0026 gained one dated `## Amendments` entry pointing here (ADR 0013); its body is unchanged. |
| 0109 | #3903 — a post-quantum hybrid KEM for sealed requests, superseding ADR 0047 D-1, D-3, D-4, D-6, D-8 and D-9 and ADR 0014 D-2 in part | [Written](adr/0109-a-post-quantum-hybrid-kem-for-sealed-requests.md), 2026-12-07, **Accepted** by the owner the same day. Taken as the next free number after 0108; 0098 and 0104 stay claimed by open pull requests. ADR 0047 and ADR 0014 each gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0110 | #4004 — the AI pacer and the AI bots on the hosted instance's key, superseding ADR 0071 D-5.1 and ADR 0072 D-8.1 in part | [Written](adr/0110-the-ai-pacer-and-ai-bots-on-the-hosted-instances-key.md), 2026-12-09, **Accepted** the same day by the owner in the open pull request #4044. ADR 0071 and ADR 0072 each gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0111 | #3604 — iOS 18 and later pairs sensors through AccessorySetupKit, with the plugin's list as fallback, superseding the owner's D-7 on #15 for iOS pairing only | [Written](adr/0111-ios-18-pairs-sensors-through-accessorysetupkit.md), 2026-12-12, **Accepted** by the owner on 2026-12-22, in #3604's pull request #4323. Claimed before 0112 to 0115 were taken and merged after them. ADR 0018 gained one dated `## Amendments` entry pointing here (ADR 0013). **Superseded** by ADR 0120 on 2026-12-28 |
| 0112 | #4334 — preset routes on famous US roads, shipped in the app under ODbL 1.0 for any solo ride, superseding ADR 0064 D-1, D-6.2, D-7.2, D-8.1 and D-9.2 in part, ADR 0032 D-1 item 2, ADR 0012 D-4 and ADR 0054 D-3.6 for the preset files | [Written](adr/0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md), 2026-12-13, **Accepted** the same day on the owner's rulings. It skipped 0111, which the open pull request #4323 (#3604) claims. ADR 0064, ADR 0032, ADR 0054 and ADR 0012 each gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0113 | #4366 — the animals in the fields may stand on open rural ground no land use maps, and on mapped farmland, superseding ADR 0107 D-1's *For* cell in part | [Written](adr/0113-the-animals-in-the-fields-may-stand-on-open-rural-ground-no-land-use-maps.md), 2026-12-14, and **Accepted** by the owner the same day, in #4366's pull request #4372 |
| 0114 | #2971 — scenery traffic in a Delivery round, which the rider is drawn clear of, and a slow car ahead as a scored hazard, superseding ADR 0065 D-10.2 in part | [Written](adr/0114-scenery-traffic-in-a-delivery-round-and-a-slow-car-ahead-as-a-scored-hazard.md), 2026-12-17, **Accepted** by the owner the same day, in #2971's pull request. ADR 0065 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0115 | #4590 — every built-in course may be a room's course, named by its id and never sent, superseding in part ADR 0060 D-11.3, ADR 0064 D-8.1, ADR 0065 D-8.1, ADR 0112 D-8.1, ADR 0028 D-7.1 and a statement of fact in ADR 0104 D-7 row 4 | [Written](adr/0115-every-built-in-course-may-be-a-rooms-course.md), 2026-12-20, **Accepted** by the owner on their ruling of that day, in #4590's pull request. Each of the six gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0116 | #4408 — a route's map data that finishes loading after the ride has started, taken up during it past what the rider can see, superseding ADR 0054 D-2.4 in part | [Written](adr/0116-a-late-corridor-is-taken-up-while-the-ride-runs.md), 2026-12-22, **Accepted** by the owner the same day, in #4408's pull request. ADR 0054 and ADR 0026 each gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0117 | #4639 — the realistic world's clear-day light, a grade inside AgX, the road in its photograph's hue, and shade made on the device (#4682), superseding in part ADR 0026 D-9 | [Written](adr/0117-the-realistic-worlds-clear-day-light-its-grade-and-shade-made-on-the-device.md), 2026-12-22, **Accepted** the same day ([ruling](https://github.com/openzigs/onyourleft/pull/4687#issuecomment-7974197470)). ADR 0026 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0118 | #4641 — a built-in route's light, worked out offline from map data and shipped under the ODbL, which would extend ADR 0112 D-1, D-2.2 and D-6.2 | [Written](adr/0118-a-built-in-routes-light-worked-out-offline-and-shipped-under-odbl.md), 2026-12-24, **Accepted** by the owner the same day |
| 0119 | #4957 — a room's other riders drawn now at the gap the room has, superseding ADR 0037 D-4 item 4 | [Written](adr/0119-other-riders-in-a-room-are-drawn-now-at-the-gap-the-room-has.md), 2026-12-26, **Accepted** the same day. ADR 0037 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0120 | #5031 — the iOS app pairs sensors from its own list again, with Apple's accessory sheet switched off, superseding ADR 0111 | [Written](adr/0120-the-ios-app-pairs-sensors-from-its-own-list-again.md), 2026-12-28, **Accepted** by the owner the same day. ADR 0111 and ADR 0018 each gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0121 | #5034 — Microsoft's Rocketbox people and movements beside the realistic road, superseding ADR 0049 D-9 and D-10, ADR 0099 D-2 and ADR 0026 D-4 in part | [Written](adr/0121-microsofts-rocketbox-people-and-movements-beside-the-road.md), 2026-12-28, **Accepted** by the maintainer 2026-12-29. ADR 0049, ADR 0099 and ADR 0026 each gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0122 | #5037 — the realistic world's road bike modelled by a script here, with maps baked from it, superseding one sentence of ADR 0049 D-8 | [Written](adr/0122-a-road-bike-modelled-by-a-script-here-with-maps-baked-from-it.md), 2026-12-28, **Accepted** 2026-12-29. ADR 0049 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0124 | #5060 — a hard daily ceiling on map requests, held by a Worker on the free plan in front of the map host, superseding ADR 0010 D-1's *Serving* row in part | [Written](adr/0124-a-hard-daily-ceiling-on-map-requests.md), 2026-12-29, **Accepted** the same day, in #5060's pull request. ADR 0010 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0125 | #5064 — a button may name the service a ride's file is saved for, superseding part of ADR 0009 L1 and R3 | [Written](adr/0125-a-button-may-name-the-service-a-ride-is-saved-for.md), 2026-12-29, **Accepted** 2026-12-30. ADR 0009 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0126 | #5056 — the HUD's *Pause* eases the trainer to a flat road and *Resume* walks the hill back, superseding ADR 0087 D-5's title in part | [Written](adr/0126-the-huds-pause-eases-the-trainer-to-a-flat-road.md), 2026-12-29, **Accepted** by the maintainer the same day. ADR 0087 gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0127 | #5106 — a rider links Strava once and each finished ride uploads by itself, superseding parts of ADR 0009, ADR 0125 and ADR 0036 | [Written](adr/0127-a-rider-links-strava-once-and-each-finished-ride-uploads.md), 2026-12-30, **Accepted** the same day for building against a stand-in. Each of the three gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0128 | #5111 — upcoming group rides and races for riders with an account, pacer rides, and results a rider opts in to | [Written](adr/0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md), 2026-12-30, **Accepted** by the maintainer the same day. Each of the eight ADRs it supersedes in part gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0129 | #5116 — a membership for riding together on the hosted server, and a higher tier for AI | [Written](adr/0129-a-membership-for-riding-together-on-the-hosted-server.md), 2026-12-30, **Accepted** the same day, but for its public wording. ADR 0105, ADR 0106 and ADR 0110 each gained one dated `## Amendments` entry pointing here (ADR 0013) |
| 0130 | #5121 — administering riders from a computer: a riders page, sign-in records and an audit log | [Written](adr/0130-administering-riders-from-a-computer.md), 2026-12-30, **Accepted** the same day, but for its published words, of which those on the pages about riders are out since #5326. ADR 0069, ADR 0105, ADR 0047 and ADR 0080 each gained one dated `## Amendments` pointer (ADR 0013) |
| 0131 | #5122 — the answer at a wrong address does not give the admin pages' address | [Written](adr/0131-the-wrong-address-answer-gives-no-address.md), 2026-12-30, **Accepted** the same day. ADR 0130 gained one dated `## Amendments` pointer (ADR 0013) |
| 0132 | #5119 — how the riders pages log a look-up, count a day of them, and ask for the passkey again | [Written](adr/0132-how-the-riders-pages-log-count-and-ask-again.md), 2026-12-30, **Accepted** 2026-12-31. ADR 0130 gained one dated `## Amendments` pointer (ADR 0013) |
| 0133 | #5122 — a suspended account's way out is recorded once an hour for each device, and is not a device's first sign-in | [Written](adr/0133-the-way-out-is-recorded-once-an-hour-and-is-no-first-sign-in.md), 2027-01-01, **Accepted** the same day. ADR 0130 gained one dated `## Amendments` pointer (ADR 0013) |
| 0123 | #5059 — a full copy of the app that opens in a browser, at a permanent address on Cloudflare Pages | [Written](adr/0123-a-copy-of-the-app-that-opens-in-a-browser.md), 2026-12-29, **Accepted** |

**The next free number is 0134.** 0133 was taken by [#5122](https://github.com/openzigs/onyourleft/issues/5122) on 2027-01-01 for how often a suspended account's way out is recorded, accepted the same day under the maintainer's delegation for ordinary ADRs. 0132 was taken by [#5119](https://github.com/openzigs/onyourleft/issues/5119) on 2026-12-30 for how the riders pages log and count look-ups, accepted by the maintainer on 2026-12-31. 0131 was taken by [#5122](https://github.com/openzigs/onyourleft/issues/5122) on 2026-12-30 for the answer at a wrong address, which gives no address, accepted by the maintainer the same day. 0130 was taken by [#5121](https://github.com/openzigs/onyourleft/issues/5121) on 2026-12-30 for administering riders from a computer, accepted the same day but for its published words. 0129 was taken by [#5116](https://github.com/openzigs/onyourleft/issues/5116) on 2026-12-30 for a membership on the hosted server, accepted the same day but for its public wording. 0128 was taken by [#5111](https://github.com/openzigs/onyourleft/issues/5111) on 2026-12-30 for upcoming group rides and races, accepted by the maintainer the same day, and 0127 was taken by [#5106](https://github.com/openzigs/onyourleft/issues/5106) the same day for linking Strava, accepted for building against a stand-in. 0126 was taken by [#5056](https://github.com/openzigs/onyourleft/issues/5056) on 2026-12-29 for the HUD's *Pause* easing the trainer to a flat road, accepted by the maintainer the same day, and ⚠️ this sentence said *"the next free number is 0123"* until then: 0125 was taken by [#5064](https://github.com/openzigs/onyourleft/issues/5064) the same day for the button that names the service a ride's file is saved for, accepted on 2026-12-30. 0124 was taken by [#5060](https://github.com/openzigs/onyourleft/issues/5060) the same day for a daily ceiling on map requests, accepted. 0123 was taken by [#5059](https://github.com/openzigs/onyourleft/issues/5059) the same day for the copy of the app that opens in a browser, accepted. 0122 was taken by [#5037](https://github.com/openzigs/onyourleft/issues/5037) on 2026-12-28 for the realistic world's road bike, modelled by a script here, accepted on 2026-12-29, and ⚠️ this sentence said *"the next free number is 0122"* until then. 0121 was taken by [#5034](https://github.com/openzigs/onyourleft/issues/5034) on 2026-12-28 for Microsoft's Rocketbox people beside the realistic road, accepted by the maintainer on 2026-12-29, and ⚠️ this sentence said *"the next free number is 0121"* until then. 0120 was taken by [#5031](https://github.com/openzigs/onyourleft/issues/5031) on 2026-12-28 for the iOS app pairing from its own list again, accepted by the owner the same day, and ⚠️ this sentence said *"the next free number is 0120"* until then. 0119 was taken by [#4957](https://github.com/openzigs/onyourleft/issues/4957) on 2026-12-26 for drawing a room's other riders now, at the gap the room has, accepted by the maintainer the same day, and ⚠️ this sentence said *"the next free number is 0119"* until then. 0118 was taken by [#4641](https://github.com/openzigs/onyourleft/issues/4641) on 2026-12-24 for whether a built-in route's light, worked out offline from map data, may be shipped under the ODbL, accepted by the owner the same day, and ⚠️ this sentence said *"the next free number is 0118"* until then. 0117 was taken by [#4639](https://github.com/openzigs/onyourleft/issues/4639) on 2026-12-22 for the realistic world's clear-day light, its grade and shade made on the device, accepted the same day, and ⚠️ this sentence said *"the next free number is 0117"* until then. 0116 was taken by [#4408](https://github.com/openzigs/onyourleft/issues/4408) on 2026-12-22 for a route's map data that finishes loading late being taken up during the ride, accepted by the owner on their ruling of that day, and ⚠️ this sentence said *"the next free number is 0116"* until then. 0111, which [#4323](https://github.com/openzigs/onyourleft/pull/4323) claimed for [#3604](https://github.com/openzigs/onyourleft/issues/3604) before 0112 to 0115 were taken, is now ADR 0111, accepted by the owner on 2026-12-22, and does not move it. 0115 was taken by [#4590](https://github.com/openzigs/onyourleft/issues/4590) on 2026-12-20 for every built-in course being allowed as a room's course, accepted by the owner on their ruling of that day, and ⚠️ this sentence said *"the next free number is 0115"* until then. 0114 was taken by [#2971](https://github.com/openzigs/onyourleft/issues/2971) on 2026-12-17 for scenery traffic and a slow car ahead in a Delivery round, accepted by the owner the same day, and ⚠️ this sentence said *"the next free number is 0114"* until then. 0113 was taken by [#4366](https://github.com/openzigs/onyourleft/issues/4366) on 2026-12-14 for the animals in the fields standing on open rural ground no land use maps, accepted by the owner the same day, and ⚠️ this sentence said *"the next free number is 0113"* until then. 0112 was taken by the epic [#4334](https://github.com/openzigs/onyourleft/issues/4334) on 2026-12-13 for preset routes on famous US roads, accepted by the owner the same day, skipping 0111, which the open pull request [#4323](https://github.com/openzigs/onyourleft/pull/4323) claims for [#3604](https://github.com/openzigs/onyourleft/issues/3604), and ⚠️ this sentence said *"the next free number is 0111"* until then. 0110 was claimed by [#4004](https://github.com/openzigs/onyourleft/issues/4004) on 2026-12-09, in its open pull request #4044, for the AI pacer and the AI bots on the hosted instance's key, accepted by the owner the same day, and ⚠️ this sentence said *"the next free number is 0110"* until then. 0104 was taken by [#3432](https://github.com/openzigs/onyourleft/issues/3432) on 2026-11-28 for bots and a group line in a room, accepted by the owner in its pull request #3464 on 2026-11-28 and merged on 2026-12-09, after 0105 to 0109 had been taken, so it did not move the next free number. 0109 was taken by [#3903](https://github.com/openzigs/onyourleft/issues/3903) on 2026-12-07 for a post-quantum hybrid KEM for sealed requests, accepted by the owner the same day, and ⚠️ this sentence said *"the next free number is 0109"* until then. 0108 was taken by [#3523](https://github.com/openzigs/onyourleft/issues/3523) on 2026-11-29 for new installs starting in the realistic world, accepted the same day on the owner's ruling on that issue, skipping 0107, which the open pull request [#3527](https://github.com/openzigs/onyourleft/pull/3527) claims, and ⚠️ this sentence said *"the next free number is 0108"* until then. 0107 was then taken by [#3475](https://github.com/openzigs/onyourleft/issues/3475) on 2026-11-29 for Quaternius CC0 kits admitted for the animals in the fields, accepted by the owner the same day on #3527. 0105 and 0106 were taken together by [#3504](https://github.com/openzigs/onyourleft/issues/3504) on 2026-11-29 for a project-run hosted instance and paying for it, accepted by the owner the same day in one pull request, skipping 0104, which the open pull request [#3464](https://github.com/openzigs/onyourleft/pull/3464) claims for #3432; ⚠️ this sentence said *"the next free number is 0104"* until then. 0103 was taken by [#3429](https://github.com/openzigs/onyourleft/issues/3429) on 2026-11-28 for crosswind and echelons, accepted by the owner in its pull request #3463 on 2026-11-28; ⚠️ this sentence said *"the next free number is 0103"* until then. 0102 was taken by [#3436](https://github.com/openzigs/onyourleft/issues/3436) on 2026-11-28 for the AI group ride's optional model touches, accepted by the owner in its pull request #3459 on 2026-11-28, and ⚠️ this sentence said *"the next free number is 0102"* until then. 0101 was taken by [#3297](https://github.com/openzigs/onyourleft/issues/3297) on 2026-11-26 for the AI group ride, proposed in its pull request for the owner; 0100 was taken by [#3245](https://github.com/openzigs/onyourleft/issues/3245) on 2026-11-26 for street names on a saved-route ride, in its pull request [#3261](https://github.com/openzigs/onyourleft/pull/3261), accepted the same day by the owner, and ⚠️ this sentence said *"the next free number is 0100"* until then. 0099 was taken by [#3250](https://github.com/openzigs/onyourleft/issues/3250) on 2026-11-26 for the model sources #3251 to #3253 may use and what a new model owes, accepted the same day on the owner's approval on its pull request #3256; 0098 is claimed by the open pull request [#2966](https://github.com/openzigs/onyourleft/pull/2966) for #2891's ridden-block cache, and ⚠️ this sentence said *"the next free number is 0098"* until then. 0097 was taken by [#2734](https://github.com/openzigs/onyourleft/issues/2734) on 2026-11-24 for in-browser Valhalla as a routing tier, accepted the same day on the owner's ruling on [#2730](https://github.com/openzigs/onyourleft/issues/2730), and ⚠️ this sentence said *"the next free number is 0097"* until then. 0096 was taken by [#3052](https://github.com/openzigs/onyourleft/issues/3052) on 2026-11-23 for street names in the open world, proposed in its pull request for the owner, and ⚠️ this sentence said *"the next free number is 0096"* until then. 0095 was taken by [#3034](https://github.com/openzigs/onyourleft/issues/3034) on 2026-11-22 for what a fit-grade side camera may report and use, accepted the same day on the owner's answers on that issue, and ⚠️ this sentence said *"the next free number is 0095"* until then. 0093 was taken by [#3010](https://github.com/openzigs/onyourleft/issues/3010) on 2026-11-22 for side-camera pairing with one scan, a remembered pairing and pairing through the instance, as a proposal accepted the same day on #3018. 0094 was taken by [#3011](https://github.com/openzigs/onyourleft/issues/3011) on 2026-11-22 for a Delivery crash that stops the drawn rider, as a proposal accepted the same day on #3017, skipping 0092, which the open pull request [#2864](https://github.com/openzigs/onyourleft/pull/2864) claims, and 0093, left to [#3010](https://github.com/openzigs/onyourleft/issues/3010), and ⚠️ this sentence said *"the next free number is 0092"* until then. 0092 was taken by [#2835](https://github.com/openzigs/onyourleft/issues/2835) on 2026-11-20, in its pull request #2864, for the AI pacer's start riding below the envelope, on the owner's ruling of that day. 0081 was taken by [#2836](https://github.com/openzigs/onyourleft/issues/2836) on 2026-11-18 for the AI bots asked about one at a time from a menu the device makes, on the owner's ruling of that day, as a proposal accepted on 2026-11-19; 0083 is claimed by the open pull request #2864, 0085 is written (the table above, #2847, in its pull request #2872), 0084 was taken by [#2856](https://github.com/openzigs/onyourleft/issues/2856) on 2026-11-19 for a scan of the instance's code agreed to in place by a narrower agreement, accepted the same day on the owner's rulings on its pull request #2863, 0086 to 0090 are written (the table above), and 0091 is claimed by the open pull request [#2951](https://github.com/openzigs/onyourleft/pull/2951) (#2886). 0082 was taken by [#2794](https://github.com/openzigs/onyourleft/issues/2794) on 2026-11-18 for the AI pacer pacing the terrain with the rider on its wheel, on the owner's ruling of that day on #2802, skipping 0081, which no issue or pull request then claimed. 0079 was taken by [#2790](https://github.com/openzigs/onyourleft/issues/2790) on 2026-11-18 for remote access without a domain and the refusal of LAN-only `http://`, and accepted the same day on the owner's approval on #2806; #2790's title had claimed it, and #2780 skipped it. 0080 was taken by [#2780](https://github.com/openzigs/onyourleft/issues/2780) on 2026-11-17 for first-run setup and the owner's claim on the loopback listener, on the owner's ruling of that day on the epic #2779, as a proposal, skipping 0078, which the open pull request [#2793](https://github.com/openzigs/onyourleft/pull/2793) (#2777) writes and #2780's own title had named, and 0079, which [#2790](https://github.com/openzigs/onyourleft/issues/2790) claims by its title, and ⚠️ this sentence said *"the next free number is 0078"* until then. 0078 was taken by [#2777](https://github.com/openzigs/onyourleft/issues/2777) on 2026-11-17 for a floor under the AI pacer's intent, Proposed, in its pull request [#2793](https://github.com/openzigs/onyourleft/pull/2793). 0075 was taken by [#2600](https://github.com/openzigs/onyourleft/issues/2600) on 2026-11-17 for the ride controls' fade, in its pull request #2670. 0076 is [#2759](https://github.com/openzigs/onyourleft/issues/2759)'s ADR 0076, written on 2026-11-17 in its pull request [#2767](https://github.com/openzigs/onyourleft/pull/2767). 0077 was taken by [#2760](https://github.com/openzigs/onyourleft/issues/2760) on 2026-11-17 for the AI pacer's line naming a cadence or power target, accepted the same day on the owner's ruling, in its pull request [#2762](https://github.com/openzigs/onyourleft/pull/2762). 0070 reached `main` on 2026-11-17, when [#2684](https://github.com/openzigs/onyourleft/issues/2684)'s pull request #2694 merged on the owner's acceptance of that day, and ⚠️ this sentence said *"the next free number is 0075"* until then. 0074 was taken by [#2710](https://github.com/openzigs/onyourleft/issues/2710) on 2026-11-16, in its pull request #2724, for a sprint instinct behind the model's moves, accepted the same day on the owner's ruling on #2724, and ⚠️ this sentence said *"the next free number is 0074"* until then. 0073 was taken by [#2720](https://github.com/openzigs/onyourleft/issues/2720) on 2026-11-16 for AI bots racing with strategy freedom inside the body's limits, on the owner's ruling of that day on the epic #2706, as a proposal, skipping 0072, which [#2712](https://github.com/openzigs/onyourleft/issues/2712) claims by its title, and ⚠️ this sentence said *"the next free number is 0072"* until then. 0072 was taken by [#2712](https://github.com/openzigs/onyourleft/issues/2712) on 2026-11-16 for a model directing the bot pacer during a ride, on the owner's ruling of that day, as a proposal written in its open pull request while 0073 reached `main`, and accepted by the owner on 2026-11-16 (its D-11). 0071 was taken by [#2707](https://github.com/openzigs/onyourleft/issues/2707) on 2026-11-16 for model-chosen lap-race bot tactics during a ride, on the owner's ruling of that day on the epic #2706, as a proposal, skipping 0070, which [#2684](https://github.com/openzigs/onyourleft/issues/2684) claims in its open pull request #2694, and ⚠️ this sentence said *"the next free number is 0070"* until then. 0069 was taken by [#2640](https://github.com/openzigs/onyourleft/issues/2640) on 2026-11-15 for the instance's own admin pages and a TLS-only admin channel, on the owner's rulings of that day on #2601, #2639 and #2646, as a proposal, and ⚠️ this sentence said *"the next free number is 0069"* until then. 0068 was taken by [#2513](https://github.com/openzigs/onyourleft/issues/2513) on 2026-11-12 for a Delivery round holding the realistic world's floor, accepted the same day on the owner's ruling on #2530, and ⚠️ this sentence said *"the next free number is 0068"* until then. 0067 was taken by [#2457](https://github.com/openzigs/onyourleft/issues/2457) on 2026-11-11 for lap-race bots racing with a strategy that reads the race, on the owner's ruling of 2026-11-10 on #2455, accepted on 2026-11-11, and ⚠️ this sentence said *"the next free number is 0067"* until then. 0066 was taken by [#2424](https://github.com/openzigs/onyourleft/issues/2424) on 2026-11-10 for the bot pacer and the rider's own ghost giving a draft in a solo ride, on the owner's ruling of 2026-11-09 on #2421, and ⚠️ this sentence said *"the next free number is 0066"* until then. 0065 was taken by [#2360](https://github.com/openzigs/onyourleft/issues/2360) on 2026-11-08 for the built-in Delivery levels, on the owner's rulings of that day, accepted the same day, and ⚠️ this sentence said *"the next free number is 0065"* until then. 0064 was taken by [#2293](https://github.com/openzigs/onyourleft/issues/2293) on 2026-11-06 for the lap race's built-in circuits, on the owner's ruling of that day, accepted the same day, and ⚠️ this sentence said *"the next free number is 0064"* until then. 0063 was taken by [#2036](https://github.com/openzigs/onyourleft/issues/2036) on 2026-11-03 for the design system's direction, on the owner's choice of direction A on #2035, as a proposal, and ⚠️ this sentence said *"the next free number is 0063"* until then. 0062 was taken by [#1557](https://github.com/openzigs/onyourleft/issues/1557) on 2026-11-01, in #1991, for building the project's own basemap archive, on the owner's ruling of that day, and ⚠️ this sentence said *"the next free number is 0062"* until then. 0061 was taken by [#1960](https://github.com/openzigs/onyourleft/issues/1960) on 2026-11-01 for the lap-race bots' course-only energy plan, as a proposal, and ⚠️ this sentence said *"the next free number is 0061"* until then. 0060 was taken by [#1895](https://github.com/openzigs/onyourleft/issues/1895) on 2026-10-30 for the lap race (the epic #1894), as a proposal, and ⚠️ this sentence said *"the next free number is 0060"* until then. 0059 was taken by [#1804](https://github.com/openzigs/onyourleft/issues/1804) on 2026-10-28 on the owner's rulings of 2026-10-27 on the epic #1803, as a proposal, skipping 0057 and 0058, which [#1748](https://github.com/openzigs/onyourleft/issues/1748) and [#1752](https://github.com/openzigs/onyourleft/issues/1752) claim, and ⚠️ this sentence said *"the next free number is 0057"* until then. 0056 was taken by [#1644](https://github.com/openzigs/onyourleft/issues/1644) on 2026-10-24 on the owner's rulings of that day on #1643, as a proposal, skipping 0055, which [#1631](https://github.com/openzigs/onyourleft/issues/1631) claims, and ⚠️ this sentence said *"the next free number is 0055"* until then. 0054 was taken by [#1538](https://github.com/openzigs/onyourleft/issues/1538) on 2026-10-21 on the owner's ruling of that day on #1533, as a proposal, and ⚠️ this sentence said *"the next free number is 0054"* until then. 0053 was taken by [#1320](https://github.com/openzigs/onyourleft/issues/1320) on 2026-10-21 on the owner's ruling of that day on #1520, and ⚠️ this sentence said *"the next free number is 0053"* until then. 0052 was taken by [#1122](https://github.com/openzigs/onyourleft/issues/1122) on 2026-10-16 on the owner's rulings of 2026-10-03 and 2026-10-04, and ⚠️ this sentence said *"the next free number is 0052"* until then. 0051 was taken by [#1347](https://github.com/openzigs/onyourleft/issues/1347) on 2026-10-14 on the owner's ruling on that issue, and ⚠️ this sentence said *"the next free number is 0051"* until then. 0050 was taken by [#1106](https://github.com/openzigs/onyourleft/issues/1106) on 2026-10-12 on the owner's decisions on that issue, and ⚠️ this sentence said *"the next free number is 0050"* until then. 0049 was taken by [#1275](https://github.com/openzigs/onyourleft/issues/1275) on 2026-10-11 on the owner's ruling on that issue, and ⚠️ this sentence said *"the next free number is 0049"* until then. 0048 was taken by [#1233](https://github.com/openzigs/onyourleft/issues/1233) on 2026-10-09 on the owner's rulings of that day, and ⚠️ this sentence said *"the next free number is 0048"* until then. 0047 was taken by [#1179](https://github.com/openzigs/onyourleft/issues/1179) on 2026-10-08 and accepted by the owner the same day, and ⚠️ this sentence said *"the next free number is 0047"* until then. 0046 was taken by [#1093](https://github.com/openzigs/onyourleft/issues/1093) on 2026-10-04 and accepted by the owner on 2026-10-07, and ⚠️ this sentence said *"the next free number is 0046"* until then. 0044 was taken by [#1058](https://github.com/openzigs/onyourleft/issues/1058) and 0045 by [#1059](https://github.com/openzigs/onyourleft/issues/1059), both on 2026-10-04 and both reserved by the epic [#1055](https://github.com/openzigs/onyourleft/issues/1055) on 2026-10-03, and ⚠️ this sentence said *"the next free number is 0044"* until then. 0043 was taken by [#991](https://github.com/openzigs/onyourleft/issues/991) on 2026-10-02, and ⚠️ this sentence said *"the next free number is 0043"* until then. 0042 was taken by [#950](https://github.com/openzigs/onyourleft/issues/950) on 2026-09-30, and ⚠️ this sentence said *"the next free number is 0042"* until then. 0041 was taken by [#936](https://github.com/openzigs/onyourleft/issues/936) on 2026-09-30, and ⚠️ this sentence said *"the next free number is 0041"* until then. 0040 was taken by [#834](https://github.com/openzigs/onyourleft/issues/834) on 2026-09-29, and ⚠️ this sentence said *"the next free number is 0040"* until then. 0036 to 0039 were taken together by [#825](https://github.com/openzigs/onyourleft/issues/825) on 2026-09-29, one pull request for four decisions, and ⚠️ this sentence said *"the next free number is 0036"* until then. 0035 was taken by [#796](https://github.com/openzigs/onyourleft/issues/796) on 2026-09-28, and **0034 was reserved for [#673](https://github.com/openzigs/onyourleft/issues/673)** and is written since 2026-09-29 ([ADR 0034](adr/0034-lucide-icons.md), bundle [#857](https://github.com/openzigs/onyourleft/issues/857)) — a reviewer who remembers this sentence calling it *"not written"* is reading the old file. ⚠️ This sentence said *"the next free number is 0034"* until then. 0033 was taken by [#527](https://github.com/openzigs/onyourleft/issues/527) on 2026-09-25. Every number from 0001 to 0028 is written — **0021 included, since
2026-09-22** — 0029, 0030 and 0031 were taken by the camera-decision work ([#378](https://github.com/openzigs/onyourleft/issues/378)–[#381](https://github.com/openzigs/onyourleft/issues/381))
in a pull request opened the same day as #248's and #330's, and 0032 was taken by #248. ⚠️ **This sentence said *"the next free
number is 0029"* and that 0021 was a live reservation, and both stopped being true on 2026-09-22**;
a reviewer who remembers either is reading the old file. It has said 0021, 0023, 0024, 0025, 0026,
0027, 0028 and 0029 in turn, each consumed by the issue named in the rows above, and the lesson each
time is the same one #340 learned first: **a written ADR cannot be renumbered without breaking
citations, so two branches taking "the next free number" at once collide**, and the cheap avoidance
is to leave a gap rather than to race. #248 left one on purpose. ⚠️ **0029–0031 landed first, so the gap #248 left is permanent and deliberate** — which is what
0012 and 0021 have each already cost once, and is the reason this table exists rather than the
sentence.

Three issues carry an acceptance criterion naming their old number — #19 (0002), #60 (0008) and #27
(0006). **The number here wins**; each issue has been commented with its new one. Renumbering a
written ADR would break citations in merged documents, which is the failure this table exists to
prevent. #57's own body asks for 0005, which ADR 0005 already holds; it was written as **0002** for
the same reason.

### Dependencies between decisions

- **ADR 0005 depends on ADR 0008 (#86).** #86 chose Capacitor + TypeScript for the mobile client
  precisely so the leaf packages and the web build are *shared* rather than reimplemented in a second
  language. Overturning TypeScript in ADR 0005 would invalidate ADR 0008; the dependency runs both
  ways and is recorded in both.
- **ADR 0005 depends on [ADR 0002](adr/0002-local-first-architecture.md) (#57).** The architecture is
  what decides where the boundary between shared domain code and deployment-specific code falls,
  which is what makes `packages/domain` platform-free rather than merely server-free.
- **ADR 0001's unconditional self-hosting depends on ADR 0002**, and ADR 0004 cites it three times —
  for the federation model, for "the athlete's signed record is the source of truth", and for
  "leaving an instance costs nothing but a re-sync". Those four citations are why 0002 is the number
  and why it could not be renumbered.
- **ADR 0005 is stricter than ADR 0001.** ADR 0001 permits per-package licence declaration; ADR 0005
  makes the boundary structural, decided by path. Deliberate: a path cannot be silently mis-declared.
- **ADR 0001 is constrained by #58 and #59.** #58 is now [ADR 0006](adr/0006-fit-codec-licensing.md)
  and it **discharges that constraint**: the codec is implemented from the public FIT protocol
  documentation and depends on nothing carrying Garmin's terms, so §2(d) never attaches and ADR 0001
  is not reopened. That conclusion is conditional — ADR 0006 names the three things that would
  overturn it, and the first is a Garmin FIT artefact reaching this repository, its lockfile, its CI
  or a contributor's toolchain. #59 is now [ADR 0007](adr/0007-patent-posture.md), which discharges
  the other half: it records what the two live patent families actually claim and the design
  constraints that keep #12's matching and #85's pacer clear of them, and it does not reopen ADR 0001
  either.
