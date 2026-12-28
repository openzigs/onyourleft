# ADR 0026: The trainer game's world goes realistic — what is drawn changes, the engine and the placement do not

- **Status**: Accepted
- **Date**: 2026-09-21
- **Deciders**: the repository owner, who ruled on
  [#430](https://github.com/openzigs/onyourleft/issues/430) on 2026-09-20 — *"I want to go
  realistic"* — and reaffirmed it on 2026-09-21: *"for 431 go realistic, I would like to do that."*
  The ruling is the owner's because it reverses three decisions of
  [ADR 0022](0022-game-scenery-model-pack.md), and because `CLAUDE.md` §3 makes a licence question
  answerable before the code is written. Everything below the ruling — how the two worlds relate,
  what is precached, which sources are in, the order of replacement — is the author's, following
  from it and from the sources in §"What was read, and when"
- **Issue**: [#431](https://github.com/openzigs/onyourleft/issues/431), under epic
  [#429](https://github.com/openzigs/onyourleft/issues/429)
- **Number**: **0026**. 0021 remains a live reservation held by
  [#330](https://github.com/openzigs/onyourleft/issues/330) and still unwritten; 0025 was taken by
  [#432](https://github.com/openzigs/onyourleft/issues/432).
  [`docs/architecture.md`](../architecture.md)'s reservation table is the check `CLAUDE.md` §7 asks
  for, and it said 0026 was free on 2026-09-21. No open issue or pull request claimed it — the one
  issue whose text names 0026 ([#395](https://github.com/openzigs/onyourleft/issues/395)) names it as
  the next free number, not as a claim
- **Supersedes**: [ADR 0022](0022-game-scenery-model-pack.md) **D-1** and **D-2** in full, and
  **D-7**'s second bullet in its *means* but not its *end* — see D-11. ADR 0022's D-3, D-4's list,
  D-5 and D-6 stand. ADR 0022 carries a dated amendment recording this; its body and its `Status`
  line are unedited, because [ADR 0013](0013-adr-amendments.md) D-2 says `Status` is part of the
  body and an amendment does not change it
- **Narrows**: [ADR 0024](0024-offline-and-caching-posture.md) **D-2** — *"the whole asset graph is
  precached"* — to the **stylised** world (D-7 below). ADR 0024 carries **no** amendment yet, and
  that is [ADR 0013](0013-adr-amendments.md) D-3: nothing it says of the shipped artefact is false
  until a realistic asset is excluded from the precache, and the pull request that does that appends
  it
- **Relates to**: [ADR 0008](0008-mobile-client-architecture.md) D-1, D-3, D-4 (the engine, the
  foreclosures and the device floor, all unchanged); [ADR 0009](0009-clean-room-posture.md) L1 and L2
  (unchanged, and newly load-bearing); [ADR 0023](0023-cc-by-assets-and-attribution.md) (the licence
  a realistic bicycle is most likely to carry); [#433](https://github.com/openzigs/onyourleft/issues/433)
  and [#434](https://github.com/openzigs/onyourleft/issues/434) (an optional native renderer, **not
  decided here**)

---

## Context

The owner rode a commercial indoor-cycling app on the Pixel Tablet on 2026-09-20 and asked how this
project's trainer game gets into that league (#429). #430 set out the two honest answers — *"stay
stylised, get richer"* or *"go realistic"* — and the owner chose the second.

That reverses the posture ADR 0022 built, which is why this is an ADR and not a pull request.
ADR 0022 made three decisions that realism cannot live with:

| ADR 0022 | What it decided | Why realism breaks it |
|---|---|---|
| **D-1** | the shapes come from **Kenney.nl**, committed as upstream bytes — D-1(a): *"the committed bytes can be the upstream bytes"* — so `ASSETS.toml`'s `source` and `sha256` describe the same file | every realistic source is too heavy to ship as published — a *"hyperreal"* Poly Haven scan is scan-density geometry with maps up to 8K (#430) — so the committed file is necessarily a **derived** one |
| **D-2** | **one author, one house style** | no single author publishes a realistic set covering trees, ground, sky, buildings and a rider |
| **D-7** (second bullet) | every model wears this repository's own `MeshLambertMaterial` and colour; since #366, a pack's colour baked into vertices and **no texture reaching the GPU** | realism is mostly **surface**, and surface is textures |

ADR 0013 D-3 is explicit that reversing a decision needs a superseding ADR rather than an
amendment, so this is that ADR, and ADR 0022 receives an amendment only to point here.

### What "realistic" does not mean, stated first because it is the likeliest misreading

The app the owner photographed is built on Unreal Engine (#429). **Realistic does not mean Unreal.**
ADR 0008 forecloses Unreal on its EULA's *Non-Compatible Licenses* clause against this project's
AGPL, *"and nothing this project can do cures it"*; Unity is closed permanently (ADR 0008 D-3);
relicensing to reach either was raised and rejected on 2026-09-20 (#434). The renderer is three.js
0.185.1 in a WebView. **The honest ceiling is a good-looking mobile game**, not a desktop title, and
every budget below is set against that ceiling rather than against the photographs.

### What is known about the device, and what is not

From #457's issue body, read over adb on 2026-09-21: the owner's Pixel Tablet is a Mali-G710 on
Android WebView 151, WebGL2 with `WEBGL_compressed_texture_astc` and `_etc`, a WebGPU adapter
present, an 800 × 1280 CSS viewport at DPR 2. **The only device ride ever measured** used a
**13 ms frame and 6 ms GPU at the 50th percentile** ([validation 0002](../validation/0002-android-shell-and-game.md) Part H §"The baseline, and where it actually lives"). ADR 0008
D-4's floor is Android 9, 3 GB, OpenGL ES 3.0, 30 fps, 720p.

⚠️ **Nothing about realistic content has been measured on any device.** #457 is the spike that
measures it — HDRI lighting, photographic surfaces, real trees, a real rider, each a toggle, on the
tablet, for twenty minutes — and it is running in parallel as a never-merged draft. This ADR does
**not** wait for it and does **not** invent its numbers. Where a question needs the device, the
decision below says *"measured by #457 before deciding"* and names what may not happen until it is.

---

## Decision

### D-1 — The art direction is realistic, and the ceiling is a good-looking mobile game

The trainer game's world is to look realistic: photographic ground and road surfaces, a sky that
lights the scene, photoscanned vegetation and buildings, and a rider with a real body on a real
bicycle. It is **a quality bar, not a look to reproduce**:

- ⚠️ **ADR 0009 L1 and L2 bind harder under this decision, not less.** *"No image, texture, 3D
  model … or world geometry derived from either product — including 'for reference'"* covers the
  owner's photographs of the commercial app in #429. They motivated the ruling; they are **not** a
  reference image, not a target for a visual gate, and not something an asset is matched against.
  L1's trade-dress limb — *do not reproduce their screen layout, colour palette and icon set as a
  set* — applies to the world's palette as much as to the HUD's.
- "Realistic" is judged on this project's own screenshots of its own renderer, which #457 commits
  and the owner looks at. That is a picture of our work, which L2 does not reach.

### D-2 — What does NOT change

Stated as a list so nobody re-derives any of it:

- **The engine.** three.js, pinned at 0.185.1, in the same Capacitor/WebView app (ADR 0008 D-1).
  No Unreal, no Unity (ADR 0008 D-3).
- **The renderer.** `apps/web/src/game/three-renderer.ts` stays the one file that names three,
  behind `port.ts` §`GameRenderer`, and `three-seam.test.ts` is unchanged (D-9 says why it needs no
  change).
- **The placement.** `scatter.ts` still decides where scenery stands, from the rider's own route —
  and so do the systems #468 added: `landform.ts`, `waterways.ts` and `settlements.ts` (#458, #459,
  #460). ADR 0022 D-4's list stands in full, and `arrangement-unchanged.test.ts`' digest is the
  test: **only what is drawn at a place changes, never the place.** A rider riding the same route in
  either world rides past the same village.
- **The HUD** stays opaque DOM panels over the world (#423).
- **The licence gates.** `CC0-1.0` and `CC-BY-4.0` under `apps/` only; `ASSET001`–`ASSET006`
  unchanged by this ADR (D-5 names the one addition #430 owes).
- **The rider's cadence rule.** `bicycle.ts`: the rider's cranks turn exactly when the HUD shows a
  cadence number, at exactly that number. A realistic rider is posed from the same crank angle.
- **The road's colour is information.** `terrain.ts` tints the surface by signed gradient against
  `MINIMUM_TINT_CONTRAST_RATIO`, and the lines share its vertex buffer. A photographic road
  **modulates** that tint and never replaces it (#425's second point), and the road stays one draw
  call.

⚠️ **The optional native renderer is not decided here.** #433 (the spike) and #434 (the ADR) ask
whether Godot should render the world beneath the WebView on Android and iOS. This ADR decides the
**art direction** and the **asset posture**, which hold whichever renderer draws them; the
three.js-specific parts (the numbers in D-6, D-8's format, D-9's lighting technique) are *per
renderer*, and #434 may make the three.js realistic path unnecessary. Nothing here presumes its
outcome in either direction.

### D-3 — Two worlds, each coherent. The stylised set is kept as the low rung, never deleted

A photoscanned rock beside a flat-shaded Kenney house looks worse than either alone (#430, and
ADR 0022 D-1(b)'s own finding). So the rule is **coherence per rung**, not per asset:

- **The stylised world** is today's: the Kenney models, #366's vertex-colour path, the
  `MeshLambertMaterial` / flat pair, the procedural surface detail. It is `quality.ts`'s
  `QUALITY_LADDER` exactly as it stands, and it is **kept, not deleted** — it is the fallback, the
  device floor's world, and the world that is precached (D-7).
- **The realistic world** is a second set of rungs above it. It is **chosen by the rider**, in the
  shape `quality.ts` §`RIDER_SHADOW_MAP_RUNG` already established for the one rung a rider must ask
  for, and — like that rung — it is never entered by the thermal logic on its own.
- **Stepping down is by whole world.** Under thermal pressure the realistic rungs reduce within
  themselves, and the realistic ladder's floor steps to the stylised ladder's **top** — every kind
  at once. No rung ever draws a **pack asset** from one world beside a pack asset from the other.
  Two things are not pack assets and are drawn in both worlds, and both are named rather than
  implied: ADR 0022 D-3's `post`, which stays procedural in both (D-12), and the rider, which is
  `bicycle.ts`'s own geometry until D-12's fourth layer lands (#369) — a stated, temporary
  exception, not a mixed pack.
- **The default is the stylised world on every device**, until a measurement taken with #457's
  procedure shows a device class holding the realistic top rung for twenty minutes with the headroom
  #457 states. Changing a default cites that measurement. **ADR 0008 D-4's floor device is never
  defaulted to realism.**

This is #431's second question answered in the shape it proposed, and it is also the answer #434
would need if the native renderer goes ahead: *the stylised world is the browser's world and the
fallback.*

### D-4 — Sources: what is in, what is out, and how a new one is added

**In**, each verified per asset at download time with the page, the date and the grant recorded in
`ASSETS.toml`:

| Source | Licence | For |
|---|---|---|
| **Poly Haven** | `CC0-1.0` — *"All assets (HDRIs, textures and 3D models) on this site are licensed as CC0"* | HDRI skies, ground and road materials, photoscanned vegetation and rocks |
| **ambientCG** | `CC0-1.0` — *"All ambientCG assets are provided under the Creative Commons CC0 1.0 Universal License"* | PBR materials |
| **MakeHuman**, exports only | `CC0-1.0` for exports (#430, read 2026-09-20) | the rider's body |
| **Kenney** | `CC0-1.0` | the stylised world, which stays Kenney's alone — ADR 0022 D-1 and D-2 still describe it exactly, and a second stylised author is the mixed house style D-2 exists to refuse |
| An individual model under `CC-BY-4.0`, verified per asset | `CC-BY-4.0`, under ADR 0023 | chiefly a road bicycle (#369) |

**Out**, whatever the convenience: **Mixamo** (Adobe forbids distributing the raw character and
animation files, and a public repository is distribution); **Quixel Megascans / Fab** (not an open
licence); anything **`-NC`** or **`-SA`**; Sketchfab's **"Free Standard"**; and anything **marked or
known to be AI-generated**. #369's rejection table is the longer record.

⚠️ **ADR 0022 D-2's author boundary is replaced by this list**, and the list is the new boundary: a
source not in it is a change to this ADR — a superseding ADR, because admitting a source is a
decision — and never a pull-request judgement. `ASSETS.toml`'s `source` column is still what makes a
new author visible in review.

⚠️ **For a CC-BY asset, ADR 0023 binds in full**: `creator`, `url` and `modified` (`ASSET006`),
and the in-app credits screen generated from them (#358, which has landed, so ADR 0023 D-7's
precondition is met). Decimation, re-texturing, rescaling and merging are modifications under
ADR 0023 D-4, and `modified` says which in words.

### D-5 — A derived asset is reproducible from a recorded input by a committed script

This **replaces ADR 0022 D-1's rule that *"the committed bytes can be the upstream bytes"*** for the
realistic world, and it keeps the property D-1 was protecting rather than abandoning it. D-1
required that `source` and `sha256` describe the same file; a derived file breaks that by
construction, so the property is restated for one:

- `ASSETS.toml` records the **upstream URL and digest of the input**, the **script** that produced
  the output, the **pinned tool version**, and the **output digest**.
- The script is committed and deterministic, and re-running it reproduces the committed output.
  If Blender's exporter turns out not to be byte-stable, that is #430's finding to record, and the
  fallback is a digest over geometry and attributes rather than a pretended byte match.
- **[#430](https://github.com/openzigs/onyourleft/issues/430) owns the pipeline and the manifest
  keys.** ⚠️ `ASSET005` refuses an unrecognised key rather than ignoring it, so **no derived asset
  can be committed until #430 teaches the checker the new keys** — which is the sequencing this ADR
  wants, and it is enforced rather than hoped for.
- **Blender is a tool, never a dependency.** Its GPL does not reach its output. Scripts that
  `import bpy` live under `apps/` (`AGPL-3.0-or-later`, GPL-3.0-compatible), never under
  `packages/` without an ADR — #430 records the reasoning. ⚠️ `LIC001`/`LIC002` do **not** scan
  `.py` today, so a Blender script under `apps/` would pass with no SPDX header at all: the pull
  request that commits the first one adds `.py` to the scanned extensions, with a fixture that goes
  red on a headerless script, in the same change.

The stylised world's Kenney files are untouched by this: they remain upstream bytes, and ADR 0022
D-5's row-before-commit rule applies to both worlds.

### D-6 — The budget is stated before the first import: its shape here, its numbers from #457

Question 1. Three things are decided now; the rest is **measured by #457 before deciding**.

**Decided now:**

- **The budget's dimensions**, per asset class (ground and road surfaces, sky/environment,
  vegetation, rocks, structures, riders): triangles per asset, texture dimension and format per
  asset, total GPU texture memory for the rung, and the build's added bytes.
- **A hard ceiling on texture size: 2048 px on a side**, whatever the source publishes. 4K and 8K
  source maps are downsized in D-5's pipeline and never committed at source resolution.
- **The realistic world never enters a first visit's download in a browser** — that is D-7.

**Measured by #457 before deciding**: the triangle budget per class, the texture-memory ceiling,
which of #457's six items fit together inside a frame with headroom for twenty minutes and at what
render scale, and the APK size the realistic set may add. These are written into source beside
`quality.ts` as constants with a test — the posture `SCATTER_MAX_ITEMS` and
`MAXIMUM_SCENERY_VARIANTS` already take — **by the issue that lands the first realistic asset, and
that issue may not merge without them.** A budget in a comment is not a budget.

⚠️ Per #431's comment of 2026-09-20: these are **three.js** numbers. If #434 adopts a native
renderer, its numbers are its own and are not inherited from these.

### D-7 — The precache holds the stylised world only. Realism is fetched when the rider asks for it

Question 3, and the collision with ADR 0024 D-2 — *"the whole asset graph is precached"*, 27 files
and 3.09 MiB uncompressed as #418 measured it — which cannot stay implicit.

- **In a browser, the stylised world stays precached**, exactly as ADR 0024 D-2 built it. A rider
  in a basement still opens the app with the network off and rides, in the stylised world.
- **The realistic set is excluded from the precache**, by a **rule** that selects it by where it
  lives in the build — an entry in `apps/web/tools/precache/precache.ts` §`PRECACHE_EXCLUSIONS` —
  and **never** by a list of file names, which would fail open against adding an asset
  (#142's defect, ADR 0024 D-2's own argument). The same pull request adds a gate in both directions:
  every stylised asset is precached, and no realistic one is.
- **It is fetched when the rider chooses the realistic world** (D-3), from the same origin as the
  app. That is static files beside the bundle, not a service: owner decision D6 is untouched.
- **The worker does not hold it for offline use.** A rider-initiated "keep the realistic world on
  this device" would be a second cache strategy, which ADR 0024 names as the signal that its own
  choice has gone wrong. It is **not decided here**; it is its own issue, if riders ask.
- **ADR 0024 is amended when this becomes true of the build, not before.** Today no realistic asset
  exists, so its D-2 still describes the shipped precache exactly, and an amendment now would record
  a decision rather than a fact — which [ADR 0013](0013-adr-amendments.md) D-3 reserves for a
  superseding ADR, and this is that ADR. The pull request whose `PRECACHE_EXCLUSIONS` entry first
  excludes an asset appends a dated amendment to ADR 0024 saying that the whole graph is no longer
  precached, pointing here.
- **Offline with the realistic world chosen, the game falls back to the stylised world and says
  so.** A silent downgrade is a rider wondering whether the setting broke.
- **Inside the Android shell** nothing is downloaded: `capacitor.config.ts` copies `apps/web/dist`
  into the APK, so the realistic set ships inside it and ADR 0024 D-4's no-worker rule is unchanged.
  The cost moves to the APK's size, which is D-6's budget. (If #434 adopts a native renderer, its
  realistic assets ship inside the APK/IPA in its own format and this bullet holds unchanged.)

### D-8 — Texture format: plain images first, KTX2 when #457 says memory forces it

Question 4. The first realistic layer ships **tiled PNG/JPEG with mipmaps**, which is #425's
position and costs no new binary. **Whether to adopt KTX2/Basis is measured by #457 before
deciding**: a 2048² RGBA texture is 16 MiB of GPU memory uncompressed before mipmaps, and the
tablet exposes ASTC and ETC, so the answer is likely to be yes for the realistic set — but "likely"
is not a measurement.

So that the decision, when it comes, does not also have to be a licence ruling, the facts were read
on 2026-09-21 from the installed tree: `three@0.185.1` (MIT) already ships `KTX2Loader.js` under
`examples/jsm/loaders/` and the transcoder as `examples/jsm/libs/basis/basis_transcoder.js` and
`basis_transcoder.wasm` (527 333 bytes), whose README gives **Apache-2.0** (Binomial's
basis_universal). ⚠️ `DEP001` reads the package's declared licence, which is MIT, and **cannot see
the vendored Apache-2.0 file inside it** — so the issue that adopts KTX2 checks that file's notice
obligations by hand, and if it copies the transcoder into the tree rather than serving it from the
package it needs an `ASSETS.toml` row like any other binary.

### D-9 — Lighting: `three-seam.test.ts`'s two light classes stand

Question 5. **Yes, they stand**, because the realistic world's lighting needs no new light class:

- **Image-based lighting** from a CC0 HDRI is an environment map — `PMREMGenerator` into
  `scene.environment` — not a light. It lights the physically based materials D-10 gives the
  realistic world and leaves the stylised world's Lambert materials alone.
- **Baked lighting and ambient occlusion** are texture or vertex data produced by D-5's pipeline.
  *"Essentially free at render time"* (#426's source) and no class at all.
- The one `DirectionalLight` stays the sun — `world.ts`'s single direction, which #426's contact
  shadows already read — so the realistic world has one sun, not a second one.

⚠️ `three-seam.test.ts` matches any capitalised `Light` in the renderer's source, so a light probe
or a spot light is a red test, which is the intended answer: **adopting either is a change to this
decision, not to the test.** Real-time shadow maps add no class and stay #426's business — the
rider-only map is already an opt-in rung; **a shadow map over the scenery is measured by #457
before deciding**.

### D-10 — Two renderer paths, and which rung uses which

Question 7.

| | Stylised rungs | Realistic rungs |
|---|---|---|
| Materials | `MeshLambertMaterial` / `MeshBasicMaterial` (`shading: 'flat'`) | physically based, textured |
| Colour | #366's vertex colours, `scenery-palette.ts` §`SCENERY_PALETTE` as the gate | the asset's own textures |
| Surfaces | `surfaceDetail`'s procedural grain and mottle | photographic tiled materials, modulating the gradient tint |
| Lighting | the sun and the ambient | the sun, the ambient and the environment map |

**Both exist, in `three-renderer.ts`**, and #366's path is not retired. ⚠️ `SCENERY_PALETTE`
enumerates the stylised world's colours and asserts them; the realistic path needs its own
statement of what it can clip under tone mapping, and **the issue that lands the first realistic
surface owes it** — the palette gate does not cover a texture and must not be read as though it did.

### D-11 — A loader-built material still never reaches the scene unasserted

ADR 0022 D-7 had two bullets. **The first stands** — one file names three. **The second is
superseded in its means and kept in its end.** Its means — in paraphrase, not ADR 0022's words —
were that every scenery model is drawn with a `MeshLambertMaterial` this repository constructs
(#341's criterion, which D-7 names as its discharge) and that no texture is sampled; realism
reverses that. Its end was the reason it
existed: *"a `MeshStandardMaterial` constructed by `GLTFLoader` from a glTF's own material block is
not in any source file … and would change how the whole scene is shaded without a single gate going
red."* That remains true and remains forbidden. The realistic path reads a glTF's textures and
factors and applies them to materials **`three-renderer.ts` constructs**, and a test asserts the
material class actually on each mesh — the same discharge #341 gave ADR 0022 D-7.

### D-12 — The order of replacement, and when a rider is offered the result

Question 6. A half-replaced world looks worse than either, so the realistic rungs are built in
layers and **offered to riders only when the world is whole**:

1. **Ground, road surface, sky and environment lighting**, together — they are most of the frame,
   and the environment map is what makes every later layer look right. #425's photographic half
   lands here.
2. **Vegetation and rocks** — `tree-broadleaf`, `tree-conifer`, `shrub`, `rock`, with far-band
   impostors if #457 shows the need — and water surfaces.
3. **Structures** — every `StructureKind` #460 introduced, buildings first.
4. **Riders** — a MakeHuman body on a CC0 or verified CC-BY-4.0 road bicycle (#369), posed from
   `bicycle.ts`'s crank angle; the bot and the ghost wear the same model, told apart as #368 tells
   them apart today.

**The realistic world is reachable only from a harness page under `apps/web/browser/` — built by
`vite.browser.config.ts`, which can never ship — and from no control in the shipped app, until
layers 1–3 have landed.** There is no "debug build" of the web client to hide it behind, and the
Android debug APK wraps the same `apps/web/dist`, so a harness page is the only place that is not
the product. Layer 4 may follow them: the rider is this repository's own `bicycle.ts` geometry rather
than a pack asset, so a realistic world with the procedural rider in it is a stated, temporary
incoherence rather than a mixed pack — and #369 is the issue that ends it. ADR 0022 D-3's `post`
stays procedural in both worlds for the reason D-3 gave, and a new kind still arrives as its own
issue.

---

## Consequences

### What this enables

- A world that can compete on looks with a mobile game, without changing the engine, the app, the
  placement or a single leaf package.
- The existing investment is kept rather than written off: the stylised world is the fallback, the
  device floor's world and the offline world.
- The realistic world costs a first-time browser visitor **nothing** until they ask for it, and
  ADR 0024's offline promise survives intact for the world that is precached.
- Every decision about sources, derivation and coherence holds if #434 later moves the drawing to a
  native renderer.

### What this costs, stated plainly

- **Two worlds is two sets of assets, two material paths and two sets of gates**, for as long as
  both exist — which is for ever, because the stylised world is the floor. That is the price of
  coherence per rung, and it is paid knowingly.
- **The asset pipeline becomes a dependency of the art.** Until #430 lands, no realistic asset can be
  committed at all (D-5), and every asset after it is a script run rather than a download.
- **The APK grows** by whatever D-6's measured budget admits, on every install, whether or not the
  rider ever chooses the realistic world.
- **The browser's realistic world does not work offline.** A rider who wants realism in a basement
  gets the stylised world and is told so.
- **Frame cost is unmeasured.** ADR 0008 D-2's gate was waived rather than passed, #247's sixty-minute
  run on the floor has never been done, and #457 measures the tablet — not the floor. D-3's
  stylised default is what keeps that from being a rider's problem.
- **More CC-BY is likely**, and with it a continuing obligation per asset (ADR 0023).

### Constraints this places on other work

| Work | What binds |
|---|---|
| Any realistic asset | Blocked until this ADR merges, until #430's manifest keys exist (D-5), and — for the first one — until D-6's budget constants exist |
| [#430](https://github.com/openzigs/onyourleft/issues/430) | D-5: recorded input, committed script, pinned tool, output digest; scripts under `apps/`; the `ASSET005` key change |
| [#457](https://github.com/openzigs/onyourleft/issues/457) | Supplies D-6's numbers, D-8's KTX2 answer, D-9's scenery shadow-map answer, and D-3's default-change measurement. Its assets stay off `main` |
| [#425](https://github.com/openzigs/onyourleft/issues/425) | Its photographic half is D-12 layer 1, and it modulates the gradient tint (D-2) |
| [#426](https://github.com/openzigs/onyourleft/issues/426) | Unchanged: contact shadows on every rung, the rider shadow map an opt-in rung |
| [#369](https://github.com/openzigs/onyourleft/issues/369) | D-12 layer 4; D-4's source list; ADR 0023 for a CC-BY bicycle |
| [#433](https://github.com/openzigs/onyourleft/issues/433), [#434](https://github.com/openzigs/onyourleft/issues/434) | Not decided here. If a native renderer is adopted, D-1, D-3, D-4, D-5 and D-12 carry over; D-6, D-8 and D-9's techniques are per renderer |
| [#418](https://github.com/openzigs/onyourleft/issues/418) | Its measured first visit stands, because the realistic set is never in it (D-7) |
| The precache (`apps/web/tools/precache/`) | D-7's rule-based exclusion and its two-way gate, landed with the first realistic asset |
| Placement — `scatter.ts`, `landform.ts`, `waterways.ts`, `settlements.ts` | Unchanged by any realistic asset. `arrangement-unchanged.test.ts`' digest does not move |

### What would make this ADR wrong

- **#457 shows the tablet cannot hold even layer 1 with headroom for twenty minutes.** Then the
  realistic world is not offered on that device class at all, D-3's stylised default becomes
  permanent there, and the realistic path's value rests on desktop browsers — which is worth
  re-asking the owner about rather than building anyway.
- **#434 adopts a native renderer.** Then the three.js realistic path may be unnecessary, and the
  right move is to stop building it rather than to finish it for symmetry; the art direction,
  sources, pipeline and coherence rule carry over unchanged.
- **The pipeline is not reproducible** (#430). Then D-5 falls back to digests over geometry and
  attributes, and if even those are unstable, derived assets lose the property ADR 0022 D-1 was
  protecting — which would be a reason to reopen this ADR, not to commit unverifiable bytes.
- **Coherence per rung proves too strict** — layer 1 alone looks better than the stylised world and
  riders want it before layer 3. That is a judgement from our own screenshots, and it would amend
  D-12's offering rule by a superseding decision, never by quietly shipping a mixed rung.
- **A source's licence changes or turns out to be wrong.** CC0 and CC-BY are irrevocable grants by
  someone who must have held the rights; `ASSETS.toml` makes each claim discoverable, not true.
- **CC-BY through an app store turns out to carry an obligation ADR 0023 did not anticipate.** It is
  ADR 0023's and ADR 0025's question, not re-argued here, but realism is what makes CC-BY assets
  likely enough for it to matter.

---

## What was read, and when

| Source | Read | What it established |
|---|---|---|
| [#431](https://github.com/openzigs/onyourleft/issues/431) and its comment of 2026-09-20 | 2026-09-21 | the ruling, the seven questions, the "what does not change" list, and that questions 1–5 are per renderer |
| [#430](https://github.com/openzigs/onyourleft/issues/430) | 2026-09-21 | the source table, the rejections, the headless-Blender measurement and the derived-asset rule; the MakeHuman CC0-exports reading of 2026-09-20 |
| [#433](https://github.com/openzigs/onyourleft/issues/433), [#434](https://github.com/openzigs/onyourleft/issues/434), [#457](https://github.com/openzigs/onyourleft/issues/457), [#425](https://github.com/openzigs/onyourleft/issues/425), [#426](https://github.com/openzigs/onyourleft/issues/426), [#429](https://github.com/openzigs/onyourleft/issues/429) | 2026-09-21 | the native-renderer question, the device facts, the spike's scope, the texture and shadow positions |
| `polyhaven.com/license` | 2026-09-21 | *"All assets (HDRIs, textures and 3D models) on this site are licensed as CC0"* |
| `docs.ambientcg.com/license/` (redirected from `ambientcg.com/license`) | 2026-09-21 | *"All ambientCG assets are provided under the Creative Commons CC0 1.0 Universal License."* |
| `makehumancommunity.org/content/license.html` | 2026-09-21 — **connection refused**; relied on #430's reading of 2026-09-20 | CC0 for exports; **re-read before the first MakeHuman asset is committed** |
| Installed tree, `three@0.185.1` | 2026-09-21 | `KTX2Loader.js`, `HDRLoader.js`, `EXRLoader.js`; `libs/basis/basis_transcoder.wasm` 527 333 bytes, README licence Apache-2.0; package licence MIT |
| `apps/web/src/game/quality.ts` | 2026-09-21 | the four-rung `QUALITY_LADDER`, `surfaceDetail` (#425's no-asset half), and `RIDER_SHADOW_MAP_RUNG` as the precedent for a rung a rider asks for |
| `apps/web/src/game/three-seam.test.ts` | 2026-09-21 | exactly `AmbientLight` and `DirectionalLight`, matched anywhere in the renderer's source |
| `apps/web/tools/precache/precache.ts` | 2026-09-21 | the precache is the build's output less `PRECACHE_EXCLUSIONS`, a list of patterns |
| [ADR 0022](0022-game-scenery-model-pack.md), [ADR 0024](0024-offline-and-caching-posture.md), [ADR 0008](0008-mobile-client-architecture.md), [ADR 0009](0009-clean-room-posture.md), [ADR 0013](0013-adr-amendments.md), [ADR 0023](0023-cc-by-assets-and-attribution.md) | 2026-09-21 | what is superseded, what is narrowed, and what stands |

⚠️ **No competitor's product, asset, screenshot or source was consulted**, and no asset was
downloaded, converted or committed in the course of writing this. ADR 0009 L2 and R2 are untouched.

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-09-26** — **The rider shadow map is no longer an opt-in rung.** D-3 cites
  `quality.ts` §`RIDER_SHADOW_MAP_RUNG` as *"the one rung a rider must ask for"*, D-9 calls it
  *"already an opt-in rung"*, and the #426 row of the
  consequences table reads *"the rider shadow map an opt-in rung"*. Since
  [#547](https://github.com/openzigs/onyourleft/issues/547) — the owner's ruling after validation
  0002 Part T, *"use bike shaped shadow over blob"* — it is the rung every **stylised** ride
  starts on, and a device has to store `oyl.game.riderShadowMap = off` to not get it. What D-3
  took from it is unchanged: the ladder still never enters it by itself, the first step down still
  leaves it for the rest of the ride (`quality.ts` §`keepsShadowMap`), and **the realistic world
  still draws the contact blob** — #547 left it there deliberately, because its rider casts into
  no map and D-6's budget and Part Z's soak were both taken with the blob. The realistic world
  remains the one set of rungs a rider must choose. Nothing in this ADR's decisions changes.

- **2026-09-27** — **D-8's condition is met, and the realistic textures are KTX2.** D-8 shipped the
  first realistic layer as plain images and made KTX2/Basis *"measured by #457 before deciding"*,
  on the argument that *"likely"* is not a measurement. The measurements now exist:
  [validation 0002](../validation/0002-android-shell-and-game.md) Part Z8 read **310 MiB** under
  the tablet's `GL mtrack` at minute 10 of the soak, against 136 MiB estimated for the set as three
  decoded it — every JPEG and PNG to RGBA8 — and
  [spike 0015](../spikes/0015-godot-realistic-world.md) §4 drew **the same committed files**
  ETC2-compressed in **81.0 MiB** and ran the GPU clock about 30 % lower. On those, the owner ruled
  on [#618](https://github.com/openzigs/onyourleft/issues/618) on 2026-09-27: keep the realistic
  textures GPU-compressed as KTX2/Basis, transcoded on the device to ASTC or ETC2, with no decode to
  RGBA8. [#618](https://github.com/openzigs/onyourleft/issues/618)'s pull request did it. What is
  now true of the tree, and was not when D-8 was written:
  - **Every realistic texture but the sky is KTX2**, made by D-5's pipeline with a second pinned
    tool, KTX-Software `ktx` v4.4.2 (Apache-2.0), measured byte-stable, so
    `realistic:process --check` still compares byte for byte and D-5's texel-digest fallback is not
    used. Colour maps are Basis ETC1S, normal maps UASTC, and a GLB's maps are KTX2 inside it under
    `KHR_texture_basisu`. The JPEG and PNG originals are gone from `apps/web/public/realistic/`.
  - **The transcoder is copied out of the pinned `three@0.185.1`**, not committed, into
    `realistic/basis/`, under D-7's own precache exclusion. D-8's hand check of its notice was made:
    it is Basis Universal v1.50, Apache-2.0 with Zstandard's BSD-3-Clause decoder compiled in, and
    v1.50 carries no `NOTICE` file. The credits screen and the third-party notices name it. It needs
    no `ASSETS.toml` row, because it is not committed, which is the case D-8's last sentence left open.
  - **The estimate is 59.3 MiB**, of which the sky (half-float, with its prefiltered environment,
    out of #618's scope) is 40.0 MiB and every other texture 19.3 MiB, where it was 136 MiB.
    `realistic-budget.ts` states the formats it assumes. What the tablet holds under `GL mtrack`
    is Part AH's #618 rows, which the owner takes.
  - **D-8's wording "plain images first" is therefore history**, and its decision was not reversed:
    it named the trigger, and the trigger was met. The HDR sky stays half-float; a compressed sky is
    its own issue. Nothing in D-2 moved: `three` is still 0.185.1.

- **2026-09-28** — **MakeHuman's own asset packs are MakeHuman, under D-4's existing row.** D-4's
  row reads *"MakeHuman, exports only"*, and until
  [#623](https://github.com/openzigs/onyourleft/issues/623) every MakeHuman input came from one
  place, the MakeHuman repository pinned at `a8bc2d54…`. On 2026-09-27 the owner ruled, on #623,
  that MakeHuman's own CC0 skin, eyebrow and pose packs come from **the same author, under the same
  CC0 grant**, as the files that row already admits, and so fall under it. That is the fact this
  entry records; it admits no new source. ⚠️ **"Exports only" has always been read as "MakeHuman's
  CC0-released data"**, not as "files an export wrote": `base.obj`, the mesh the row first admitted,
  is MakeHuman's released data rather than an export, and so are the skin image and the eyebrow
  files here — so the phrase is not to be read as excluding these packs. What #623's pull request
  found and relied on:
  - **The host** is MakeHuman's own asset site: the pack's page at
    `static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html` and its archive
    at `files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip`,
    pinned in `inputs.lock.json` by its SHA-256 with every file taken out of it.
  - **The pack** is *"Makehuman system assets"*, and from it the rider takes **one skin,
    `young_caucasian_male`**, and **one eyebrow, `eyebrow001`**. The page lists each asset with its
    author and licence; both read **author `makehuman_system`, licence CC0**, read 2026-09-28, and
    the pipeline refuses a file unless its own asset's row does (`sources.ts`
    §`systemAssetVerdict`). Each text file among them carries the same header as the repository's
    `base.obj` — *"This asset was explicitly released as CC0 in september 2020"* — naming the same
    copyright holders.
  - **Pose packs** are within the same ruling and no pose pack is used, so none is pinned.
  - ⚠️ **The site's other skin and eyebrow packs are NOT under this row.** *"Skins 01"*, *"Skins
    02"*, *"Skins 03"* and *"Eyebrows 01"*, read 2026-09-28, are by community authors — Mindfront,
    MargaretToigo, jartur69 and others — so the ruling's premise, the same author, is false of them.
    None is taken, and admitting one would be the superseding ADR this section's own D-4 names.
  - **Clothes packs** were not ruled in: the rider's kit is this repository's own drawing, dedicated
    `CC0-1.0` as the app icons are (ADR 0024 D-5).

- **2026-09-29** — **The realistic world no longer draws the round contact blob.** The 2026-09-26
  entry above records that *"the realistic world still draws the contact blob"*; since
  [#626](https://github.com/openzigs/onyourleft/issues/626) it draws the realistic riders'
  **bike-shaped shadow** instead, on the same `'contact'` rungs, as one instanced transparent draw
  of its own that replaces the blob's — the draw-call count is unchanged — and the stylised world keeps the blob and the shadow map exactly as #547 left
  them. It is #626's option 1 — a silhouette, not the 512² shadow map: `rider-silhouette.ts` makes
  the rider and bicycle's side view once, when a view builds its realistic world (256 × 128, two
  bytes a texel, 64 KiB, no build byte), and `three-renderer.ts` §`RiderSilhouetteBelt` casts it
  along `world.ts`'s one sun every frame. Because the side view does not depend on the sun or the
  heading, it is made once rather than per route as #626 expected. No depth pass, no draw call and
  no frame triangle are added; the ghost still casts none. What the tablet measures of it, and
  whether the owner wants option 2 beside it, is validation 0002 Part AH's and #626's, not this
  entry's. Nothing in this ADR's decisions changes: D-6's budget gains a 128 KiB line for it
  (`realistic-budget.ts` §`REALISTIC_RIDER_SILHOUETTE_BYTES`) inside the texture ceiling.

- **2026-10-01** — **The stylised world now uploads one texture and is not Kenney's alone.** The
  supersession table records D-7's second bullet for the stylised world as *"no texture reaching
  the GPU"*, and the source table says the stylised world *"stays Kenney's alone"*. By the owner's
  ruling in [#966](https://github.com/openzigs/onyourleft/issues/966) — the On Your Left wordmark
  on a race's start gate and on billboards, in **both** worlds — the stylised world uploads exactly
  one texture, `apps/web/src/game/brand/game-wordmark.png` (the owner's `CC-BY-4.0` artwork, #965,
  precached), and the realistic world draws the same picture as
  `apps/web/public/realistic/game-wordmark.ktx2` under D-7 and D-8 like its other textures. It is a
  **brand mark, not a second scenery author**: every stylised model is still Kenney's, so D-2's
  refusal of a mixed house style in the scenery stands, and no rung mixes the two worlds' scenery
  (D-3). Nothing in this ADR's decisions changes. ADR 0022 carries the matching entry.
  ([#966](https://github.com/openzigs/onyourleft/issues/966))

- **2026-10-11** — **D-4's source list is superseded by
  [ADR 0049](0049-open-asset-sources-for-the-realistic-world.md), and D-4's rule is not.** D-4 says
  a source not in its list is *"a superseding ADR, because admitting a source is a decision"*. On
  the owner's ruling on [#1275](https://github.com/openzigs/onyourleft/issues/1275), ADR 0049 is
  that ADR: its D-10 is now the whole list — this one's five rows, and four more — and it is the
  table to read. What is false of the body above since then: D-4's **In** table and **Out** sentence
  are no longer the complete list, and *"anything marked or known to be AI-generated"* now has a
  definition (ADR 0049 D-2: the output of a trained generative model; a deterministic tool run from
  committed parameters is not). What still stands, unchanged: the list is the boundary, a new source
  is a superseding ADR and never a pull-request judgement, ADR 0023 binds in full for a CC-BY
  asset, and every other decision in this ADR. Since the same pull request the list is also held in
  code (`apps/web/tools/realistic/sources.ts` §`ADMITTED_SOURCES`, §`BARRED_SOURCES`), with a test
  that reads ADR 0049 and holds the two to each other. No asset was added.
  ([#1275](https://github.com/openzigs/onyourleft/issues/1275))
- **2026-11-06** — **D-3's step down is on frame time, not thermal pressure.** D-3 says the realistic
  rungs reduce *"under thermal pressure"*, and until this date the ladder read Android's thermal
  forecast beside frame time. On [#2289](https://github.com/openzigs/onyourleft/issues/2289) the
  owner's Pixel 8 left the realistic world on that forecast at 46 s and 66 s while drawing it at
  59–60 fps, and the owner ruled: *"ignore heat entirely. The quality ladder decides on frame time
  alone, and Android throttles the device itself if it gets too hot."* `apps/web/src/game/quality.ts`
  §`nextWorldQuality` now steps the realistic rungs down, and out to the stylised top, only on
  sustained frame time over `FRAME_MS_REDUCE_ABOVE` (45 ms, unchanged); the whole-world rule and
  every other part of D-3 stand. ADR 0008 carries the matching entry.
- **2026-11-12** — **D-3's step out of realism is held while a Delivery round runs.** This is a
  decision, not an amendment, and is made by [ADR 0068](0068-a-delivery-round-holds-the-realistic-worlds-floor.md),
  which supersedes that part of D-3 and no other ([#2513](https://github.com/openzigs/onyourleft/issues/2513)).
- **2026-11-18** — **The people on the pavements wear MakeHuman's own clothes, shoes and hair.**
  ⚠️ **Written by the pull request that took them, and waiting on the owner's confirmation.** The
  2026-09-28 entry above ends *"Clothes packs were not ruled in"*. On 2026-11-18 the owner asked,
  *"can we get better pedestrian models and make the car model better"*, and then, *"can we use a
  real model for the pedestrian. find a free one to use or a couple"*. This entry reads that as the
  ruling the earlier one lacked, for exactly this much: the **clothes, shoes, hair and second skin
  inside MakeHuman's own system assets pack** — the archive that entry already admits and
  `inputs.lock.json` already pins by its digest (`b542127a…0107`), from which the rider's skin and
  eyebrow come. It admits no new source and no new archive. What the pull request found and relied on:
  - **Each asset's own row** on the pack's page,
    `static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html`, read
    on the evening of 2026-11-18 (`inputs.lock.json` dates the read in UTC, 2026-11-19), reads **author `makehuman_system`, licence CC0**: the clothes `male_casualsuit06`,
    `female_elegantsuit01`, `male_casualsuit05`, `shoes05`, `shoes01` and `shoes02`; the hair
    `short02`, `ponytail01` and `short01`; and the skin `young_caucasian_female`. The pipeline
    refuses a file unless its own asset's row does (`sources.ts` §`systemAssetVerdict`), and each
    text file among them carries the header the 2026-09-28 entry quotes.
  - **The same premise as that entry, and no wider**: the same author under the same CC0 grant.
    The site's other clothes and hair packs are by community authors and are NOT under this entry;
    admitting one is still the superseding ADR D-4 names.
  - ⚠️ **Nobody wears a mark.** The pack's `male_casualsuit02`, `male_casualsuit04`,
    `female_casualsuit01` and `female_casualsuit02` print MakeHuman's own wordmark across the chest
    and are not taken. `male_casualsuit06` prints it smaller, on a plain white shirt, and
    `apps/web/tools/realistic/blender/process_people.py` §`PAINT_OVER` paints it out before
    anything reads the picture — the remedy ADR 0049's 2026-10-23 entry names for branding in a
    bundled picture. Every photograph's corner carries its publisher's address, and none is inside
    a tile of the shipped atlas. If the owner would sooner that shirt were not worn at all, the
    people are two and not three until another plain garment is found.
  - **What ships**: `apps/web/public/realistic/people.glb` and `people_atlas_1024.ktx2`
    (`realistic-assets.ts` §`REALISTIC_PEOPLE`), 391 045 bytes, which takes D-6's build ceiling
    from 46 MiB to 47 (`realistic-budget.ts` §`REALISTIC_BUILD_BYTES`) — a rise the owner has not
    ruled on either, and is asked to with this entry.
  Nothing else in this ADR's decisions changes. ADR 0049 carries the matching entry.
- **2026-11-29** — **D-3's stylised default is superseded: new installs start in the realistic
  world.** This is a decision, not an amendment, and is made by
  [ADR 0108](0108-new-installs-start-in-the-realistic-world.md), on the owner's ruling on
  [#3523](https://github.com/openzigs/onyourleft/issues/3523). It supersedes D-3's last bullet (the
  stylised default, the measurement it waited for, and the floor device never defaulted to realism)
  and no other part of D-3 or of this ADR.
- **2026-12-09** — **three.js is pinned at 0.187.0, no longer 0.185.1.** D-2 names the engine as
  *"three.js, pinned at 0.185.1"*, and D-8 and "What was read" measure the installed `three@0.185.1`.
  On the owner's ruling of 2026-12-09 on Dependabot's
  [#3559](https://github.com/openzigs/onyourleft/pull/3559), the app pins `three` and `@types/three`
  at 0.187.0. The engine, the renderer file and everything else D-2 lists are unchanged. What the
  move owed, taken from the installed tree on 2026-12-09: `PMREMGenerator`, `HDRLoader.js`,
  `GLTFLoader.js` and `KTX2Loader.js` still resolve where they did, and
  `examples/jsm/libs/basis/` is byte-identical to 0.185.1's, so D-8's 527 333-byte
  `basis_transcoder.wasm` is unchanged. Two changes reach this ADR's world. 0.187's `GLTFLoader`
  hands an embedded KTX2 image to `KTX2Loader` as bytes instead of fetching it back through a
  `blob:` URL (mrdoob/three.js#35193), so the demo page's `connect-src` no longer allows `blob:`.
  And a `PMREMGenerator` map is now a cube render target with its prefiltered levels as mipmaps,
  not a cube-UV atlas, and the `cube_uv_reflection_fragment` chunk is gone: the realistic water
  samples it as a `samplerCube`, and a 2K sky's environment map is estimated at 16 776 192 bytes
  rather than 25 165 824 (`realistic-budget.ts` §`environmentMapBytes`).
  The generated trees stay recorded as made on three 0.185.1; their digests are unchanged under
  0.187.0, and `generated-trees.test.ts` holds that.
- **2026-12-14** — **A realistic ride waits for its world before it starts.** *Accepted by the
  owner on 2026-12-14.* On the owner's ruling of 2026-12-14 on
  [#4362](https://github.com/openzigs/onyourleft/issues/4362), a ride on a device that can draw the
  realistic world, with that world chosen, no longer starts in the stylised world and swaps when the
  realistic set arrives (#475's order). It shows a loading screen, *"Loading the realistic world…"*
  with a progress bar, and builds nothing until the world has loaded **and** the view has been
  prepared with it (#547's order, #2663's guarantee): no ride clock, no recording, no lap or
  countdown, no trainer target or resistance, for every kind of ride. After 20 seconds it keeps
  waiting and offers *"Start in the simple world"*. D-7's fallback is unchanged: a load that fails
  or rejects starts the ride at once in the stylised world and says so, without waiting the 20
  seconds. Leaving the screen while it waits cancels the ride and starts nothing; files of the world
  already asked for still finish downloading and are kept for the visit, and aborting them is
  [#4375](https://github.com/openzigs/onyourleft/issues/4375). A device with no
  renderer, or with the stylised world chosen, starts as before.
  What this leaves of the arrival machinery, in `apps/web/src/game/quality.ts`:
  `REALISTIC_ARRIVAL_LIMIT_MS` (120 s, #2289) and `realisticArrivalLapsed` are **removed**: they
  bounded how long a ride drew the stylised world under a realistic rung, and no ride does that now.
  `REALISTIC_SETTLING_SAMPLES` is **kept, unchanged**: the world is uploaded by the prepare before
  the ride's first counted frame, so the window should find nothing to discount, and it stays as
  cheap insurance against a first frame that still links a program. Tiles that stream in after the
  ride has started are not part of this entry. Nothing else in this ADR's decisions changes. The
  owner's answers of 2026-12-14: (1) this entry is accepted as written; (2) the settling window is
  kept for now, and revisited once the tablet's moving-ride frame check has been read. The owner
  approved the two sentences the rider sees, *"Loading the realistic world…"* and *"Start in the
  simple world"*, the same day.

- **2026-12-14** — **The loading screen waits for the route's map data too, and offers a second
  way off.** *Recorded on the owner's rulings of 2026-12-14; the owner approved the sentence the
  rider sees, "Start without scenery", the same day. This entry's own wording awaits the owner's
  acceptance.* On [#4367](https://github.com/openzigs/onyourleft/issues/4367), a realistic ride
  whose world has loaded also waits on the same screen for the route's corridor read, which the
  chooser began, to answer: ADR 0054 D-2.4 fixes the corridor at the start, so a ride started
  before the read answered had none for its whole length. A read that answers with no corridor
  (offline, outside the archive, off) starts the ride at once; a world that fails to load starts
  D-7's fallback at once, without waiting on the read. On the owner's ruling on pull request
  [#4402](https://github.com/openzigs/onyourleft/pull/4402), where the world has loaded and only
  that read is still running when *"Start in the simple world"* is offered, the screen also
  offers *"Start without scenery"*, after it in the focus order. It starts the ride at once in the
  realistic world without the corridor. ADR 0054 D-2.4 is unchanged: the ride's corridor is fixed
  at its start, the read is abandoned as the ride starts, and a corridor that arrives later is not
  drawn on that ride. *"Start in the simple world"* is unchanged. Nothing else in this ADR's
  decisions changes.
- **2026-12-15** — **Leaving the loading screen aborts the world's download.** *Accepted by the
  owner on 2026-12-15.* This is the change the 2026-12-14 entry's sentence *"files of the world already
  asked for still finish downloading … aborting them is #4375"* pointed to, made on
  [#4375](https://github.com/openzigs/onyourleft/issues/4375). A rider who leaves the loading screen
  after the world's files were asked for now aborts every request of that load still in flight,
  unless another ride is waiting on the same load. An aborted load swaps nothing in and releases
  what it had loaded, even if every file had arrived. The next realistic ride starts a fresh load and
  is not shown D-7's notice. *"Start in the simple world"* still does not abort: that load runs on,
  and its world is kept for the next ride of the visit. The download of the renderer itself (the
  `three` chunk) still cannot be aborted. No sentence the rider sees changes, and nothing else in
  this ADR's decisions changes.
- **2026-12-22** — **The 2026-12-14 entry on
  [#4367](https://github.com/openzigs/onyourleft/issues/4367) says ADR 0054 D-2.4 is unchanged and the
  ride's corridor is fixed at the start. From this date that is no longer so for a ride started before
  its read answered**: [ADR 0116](0116-a-late-corridor-is-taken-up-while-the-ride-runs.md) (#4408, on
  the owner's ruling of 2026-12-22) has that ride take the corridor up when it arrives. The loading
  screen, its waits and its two buttons are as that entry has them.
- **2026-12-22** — **D-9's light on a clear day, the road's colour and where baked light comes
  from are changed in part by
  [ADR 0117](0117-the-realistic-worlds-clear-day-light-its-grade-and-shade-made-on-the-device.md).**
  **Accepted** the same day
  ([ruling](https://github.com/openzigs/onyourleft/pull/4687#issuecomment-7974197470)),
  in [#4639](https://github.com/openzigs/onyourleft/issues/4639)'s pull request. It supersedes in
  part: D-9's light as solved to the stylised world's
  at an exposure of 1, on a clear day only; D-9's second bullet, that baked lighting is produced
  by D-5's pipeline, which may also be worked out on the device
  ([#4682](https://github.com/openzigs/onyourleft/issues/4682)); and *What does not change*'s
  sentence that a photographic road modulates the gradient tint and never replaces it, where the
  tint keeps its luminance exactly and takes the photograph's hue. D-9's three statements about
  light classes, D-10 and the gradient cue's contrast are unchanged. Nothing else in this ADR's
  decisions changes.
- **2026-12-26** — **D-3's step down is on stutter as well as on a slow average, and it comes back
  slowly.** On the maintainer's decision of that day
  ([#4933](https://github.com/openzigs/onyourleft/issues/4933)): *"the ladder steps down when a ride
  stutters, and comes back when it can."* The 2026-11-06 entry above has the realistic rungs step
  down only on sustained frame time over `FRAME_MS_REDUCE_ABOVE`. They now step down on that **or**
  on the share of late frames in a window: 15 of the last 300 drawn frames over that same 45 ms,
  spread over more than half the window. The figures were chosen from the tablet runs recorded on
  2026-12-26, played back frame by frame, and stand with the results in
  `apps/web/src/game/late-frames.ts`. Three things follow. The realistic ladder has a sixth rung, in
  front of #3282's: the first step down gives up sharpness, 0.83 of what the ride started at, and no
  tree, building or light. A step back up, by whichever rule the ride stepped down, now waits for a
  minute of smooth riding, from which riding that is not smooth is taken off, and for longer each
  time a climb does not hold, where it took half a second. And the share never takes a ride out
  of the realistic world: only the slow average does, as before. Frame time stays the only input, 45 ms is unchanged, stepping down out of realism is still by whole
  world and for the rest of the ride, and the stylised ladder is untouched. Nothing else in this
  ADR's decisions changes.
- **2026-12-27** — **On one built-in route the realistic world is drawn at a steady 30.** On the
  maintainer's decision of that day ([#5006](https://github.com/openzigs/onyourleft/issues/5006)),
  after riding the same stretch of the Central Park loop on a tablet at full speed and at 30: the
  steady 30 is the smoother. The realistic rungs draw at the display's rate, and still do. A
  built-in route may now hold a ride on any of them to the lower of 30 and the rung's own cap, and
  the Central Park loop does; another takes it with one entry (`apps/web/src/game/presets/presets.ts`
  §`STEADY_PRESETS`). It is not a step of the ladder, so D-3's order stands: under pressure the world
  still gives up detail, and then itself, before a rung gives up frame rate. A ride that falls back to
  the stylised world is at that world's own rate and quality at once. A lap race, a Delivery round and
  a capture are not held. The two rules a realistic ride steps down on are unchanged; on a held ride
  a picture that stood a refresh longer than it should counts in the share of late frames, whichever of
  its refreshes came late and also where that is under the same 45 ms, as on a 90 or 120 Hz display;
  and the minute of smooth riding a climb waits for is a minute ridden. Nothing else in this ADR's
  decisions changes.
- **2026-12-28** — **More of MakeHuman's own system assets pack is worn, by eight people instead of
  three.** ⚠️ **Written by the pull request that took them, and waiting on the owner's
  confirmation**, as the 2026-11-18 entry it widens is. [#5034](https://github.com/openzigs/onyourleft/issues/5034)
  asks for more people, dressed for the season, and keeps the source: *"MakeHuman's base mesh and its
  own system assets pack (CC0, pinned in `inputs.lock.json`)"*. So there is no new source, no new
  archive and no new download: the members below come out of the archive that entry pins by its digest
  (`b542127a…0107`), each on its own `makehuman_system`, CC0 row of the pack's page, read again on
  2026-12-28 by the pipeline, which refuses a member whose row says anything else.
  - **Taken now, beside that entry's**: the skins `middleage_caucasian_male`, `old_asian_female`,
    `old_african_male`, `young_african_female`, `middleage_caucasian_female` and `young_asian_male`;
    the clothes `male_casualsuit01`, `male_casualsuit03`, `male_elegantsuit01`, `female_sportsuit01`,
    `fedora01` and `shoes04`; and the hair `short03`, `short04`, `bob02`, `afro01` and `braid01`.
  - ⚠️ **`shoes05` is no longer taken.** Its photograph is of a maker's trainer, with that maker's
    three stripes on its sides, and it was in the shipped atlas from 2026-11-18 to this date: that
    entry's *"Nobody wears a mark"* missed it. `shoes06` prints another maker's tick and is not taken
    either. Every picture taken was looked at for a mark, whole, before it was named here.
  - **Made here, from no picture**: the coats, the running tops, the leggings, the knitted hats and
    the scarves, by `apps/web/tools/realistic/blender/process_people.py`, from MakeHuman's own body and
    its own `helper-tights` and `helper-skirt` surfaces.
  - **What ships**: `apps/web/public/realistic/people.glb` and `people_atlas_2048.ktx2`, 2 213 618 bytes
    for the 370 236 of the three, inside D-6's build ceiling as it stands. The atlas is 2048 px where
    it was 1024 (`realistic-budget.ts` §`REALISTIC_TEXTURE_PIXELS`), inside the texture ceiling.
  Nothing else in this ADR's decisions changes. ADR 0049 carries the matching entry.
