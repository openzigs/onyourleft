# Spike 0050 — Unreal Engine for the realistic world: licence, our models, graphics, frame rate, and what a proof of concept would take

- **Date**: 2026-12-22
- **Issue**: [#4617](https://github.com/openzigs/onyourleft/issues/4617), asked for by the owner on
  2026-12-22. Area: the realistic world, whose epic is
  [#615](https://github.com/openzigs/onyourleft/issues/615). It starts from
  [ADR 0008](../adr/0008-mobile-client-architecture.md) D-3,
  [ADR 0026](../adr/0026-realistic-game-world.md), [spike 0014](0014-godot-beneath-the-webview.md),
  [spike 0015](0015-godot-realistic-world.md),
  [spike 0024](0024-webgpu-renderer-on-the-realistic-world.md) and the owner's ruling of 2026-09-26
  on [#434](https://github.com/openzigs/onyourleft/issues/434).
- **Status of this file**: ⚠️ **desk research only. Nothing was built, installed or measured.** No
  Epic account was created, no engine was downloaded and no licence was accepted. The one file
  fetched from the engine's public repository is the agreement's own text (`LICENSE.txt`), which has
  to be read before anybody can decide whether to accept it. No engine source is quoted. Every date
  below without another year is 2026, and every external page was read on **2026-12-22**.

A spike is a dated measurement that decides nothing (`docs/agents/conventions.md` §7). This one
changes no ADR and no application code.

## The short answer

1. **Can we use it?** **Not today, and not by a change of mind alone. But the reason ADR 0008 gives
   is out of date.** Epic published a new End User License Agreement on **2026-12-10**, with Unreal
   Engine 5.9. The *Non-Compatible Licenses* clause ADR 0008 quotes, with its list naming the GPL,
   **is not in it**. One sentence of the same kind survives, and a new sentence says the rest of a
   product is ours to license as we choose. That is a change to Epic's terms, which is the one event
   ADR 0008 D-3 says reopens Unreal, so **the question is reopened; the answer is not yet yes**.
   Three things still stand in the way of a shipped client: the surviving sentence read against the
   AGPL's own terms, which Epic's change does not touch and which needs a lawyer; the owner's
   standing ruling against a linking exception (ADR 0008 D-3); and this project's own rule that a
   non-OSI licence fails everywhere ([ADR 0015](../adr/0015-dependency-licences.md) D-4). A
   local proof of concept that is never distributed and combines no AGPL code looks possible on the
   text, but it starts with accepting the agreement, which is an act of the owner's.
2. **Can we reuse the models?** **The files, mostly yes; the world, mostly no.** The 44 realistic
   `.glb` files and their source pictures are CC0-1.0 or CC-BY-4.0 and may be used in any engine.
   Unreal imports glTF. Whether it reads the KTX2/Basis textures we ship could not be confirmed, so
   count on re-exporting them as plain pictures from our own pipeline. But most of what a rider sees
   has **no file**: the road, the ground, water, bridges, buildings, the bicycle, six species of tree and
   bush, the rider's pedalling pose and every placement are computed in TypeScript at run time, and every
   surface's look is GLSL written for three.js.
3. **Would it look better?** **Somewhat, and not in the way the name suggests.** On a tablet and an
   iPad what ships is Unreal's *mobile* renderer, and Epic's own table for 5.9 marks **Nanite,
   Lumen and virtual shadow maps "No"** on it. What it does offer that our world does not draw
   today is whole-scene sun shadows, anti-aliasing and screen-space effects. Godot draws the same
   whole-scene shadows, and spike 0015 measured that the tablet can afford them in a native
   renderer, in a five-minute run of one test route.
4. **Would it be faster?** **Not above 60 on the tablet, and no gain is shown below it.** The
   display is 60 Hz and no renderer goes above it. three.js held that rate in the recorded
   20-minute runs of one test route (spikes 0015 and 0024, September and October). That is not
   shown for today's `main` or for the built-in routes. Where a route falls short of 60, a
   renderer with more headroom might draw more frames; nobody has measured that. A native
   engine can buy *headroom* (a cooler tablet, room for shadows): Godot measured the GPU clock 30 %
   lower, a figure that was never attributed between the engine and its compressed textures. Nothing
   published supports a number for Unreal on our scene, and this file predicts none.
5. **What would it take?** A second renderer beside three.js, for good, because the web client
   cannot move; a bridge from the TypeScript simulation; every procedural mesh and every shader
   written again; a build that standard GitHub runners very probably cannot do; a lawyer; and three
   superseding ADRs. §"The smallest honest proof of concept" sets its kill criteria in advance.

**Recommended next step**: record the changed fact, and do not build an Unreal proof of concept
yet. The reasons and the owner's decisions are at the end. **The owner ruled the same day that
Unreal is not pursued** (*The owner's ruling*, at the end).

## How each source was read

| Source | Where | How it was read on 2026-12-22 |
| --- | --- | --- |
| Unreal Engine EULA, *"Last updated: December 10, 2026"* | `LICENSE.txt` at the root of the public repository `UnrealEngine/UnrealEngine`, branch `release` at `57158df6`, blob `be120f7a3eaf92eaf11c6e433bd0a5f36d9e288b` | **As bytes**, through GitHub's API: 39 274 bytes, SHA-256 `f3335b8899e7f2498fb3a632e83914f4765073acdbe580432befd52575826134`. Only this file was fetched. The repository's own description reads *"By downloading or using Unreal Engine, you are agreeing to be bound by the Unreal Engine EULA (LICENSE.txt or https://www.unrealengine.com/eula)"* |
| The same agreement on Epic's site | `https://www.unrealengine.com/eula/unreal` | ⚠️ **Not read.** HTTP 403 (a bot challenge), as ADR 0008 found in September. So that the repository's text is the site's text **could not be confirmed directly** |
| The EULA PDF ADR 0008 cites | `https://cdn2.unrealengine.com/unreal-engine-end-user-license-agreement-d2812e10c642.pdf` | **As bytes.** Still served, still 327 535 bytes, still SHA-256 `f08c6864…2b5ef5f`, PDF created 2022-03-24. ⚠️ **A reader who re-checks only this URL will conclude that nothing changed** |
| A later EULA PDF, "18.1" | `https://cdn2.unrealengine.com/unreal-engine-end-user-license-agreement-18-1-a8e14000e547.pdf` | As bytes: 326 716 bytes, created 2023-05-03. It still carries the *Non-Compatible Licenses* clause |
| The release announcement on Epic's forum, *"Unreal Engine 5.9 Released"*, first post dated 2026-12-10 | `https://forums.unrealengine.com/t/unreal-engine-5-9-released/2880274` | Through a fetch tool that returns an extraction of the page. The extraction showed no staff badge on the poster |
| Epic's news post on the change | `https://www.unrealengine.com/news/whats-changing-in-the-unreal-engine-eula-with-5-9` | ⚠️ **Not read** (HTTP 403). Known only through two press summaries: [dev.ua](https://dev.ua/en/news/epic-games-updated-the-unreal-engine-59-license-allowed-public-distribution-of-the-source-code-and-raised-the-revenue-threshold-to-10-million) (2026-12-11) and [biunivoca.com](https://www.biunivoca.com/en/blog/what-s-changing-in-the-unreal-engine-eula-with-5-9) (2026-12-14). Neither is a primary source, and nothing below rests on them alone |
| Unreal Engine 5.9 documentation | Each page, with its full address, under *Epic's pages and the other addresses* below | Through the same fetch tool. ⚠️ **Its short quotations were not checked character by character against the page**, and two pages titled *5.9* still state 5.8's toolchain |
| FSF, *Frequently Asked Questions about the GNU Licenses*, dated 2026-01-13 | `https://www.gnu.org/licenses/gpl-faq.en.html` | As bytes |
| GNU AGPL 3.0 | this repository's [`LICENSE`](../../LICENSE) | The committed file |
| GitHub-hosted runner sizes | `https://docs.github.com/en/actions/reference/runners/github-hosted-runners` | Through the fetch tool |
| Godot's licence | `https://godotengine.org/license/` | Through the fetch tool |
| Our assets, renderer and recorded measurements | [`ASSETS.toml`](../../ASSETS.toml), `apps/web/`, [validation 0002](../validation/0002-android-shell-and-game.md), spikes 0014, 0015 and 0024 | This repository at `a1f700d7` |

### Epic's pages and the other addresses

All read on 2026-12-22. The addresses were added after the pull request's review, by finding and
reading each page again the same day; where a page is not the one first read, this is the one a
claim can be checked against. A documentation address with no version in it serves the current
version, which was 5.9 on the day.

| Page | Address | What rests on it |
| --- | --- | --- |
| *Rendering Features Reference* (its mobile table is the *Mobile Rendering Features Reference*) | <https://dev.epicgames.com/documentation/unreal-engine/rendering-features-reference> | §3's feature table |
| *Using the Desktop Renderer on Mobile* | <https://dev.epicgames.com/documentation/unreal-engine/using-the-desktop-renderer-on-mobile-in-unreal-engine> | §3, the second path |
| *Using Lumen Global Illumination on Mobile* | <https://dev.epicgames.com/documentation/unreal-engine/using-lumen-global-illumination-on-mobile-in-unreal-engine> | §3 and §4, Lumen |
| *Frame Pacing for Mobile Devices* | <https://dev.epicgames.com/documentation/unreal-engine/frame-pacing-for-mobile-devices-in-unreal-engine> | §4, frame pacing and 120 Hz |
| *Importing glTF Files Into Unreal Engine* | <https://dev.epicgames.com/documentation/unreal-engine/importing-gltf-files-into-unreal-engine> | §2, the editor import |
| *glTF File Format Support* | <https://dev.epicgames.com/documentation/unreal-engine/gltf-file-format-support-in-unreal-engine> | §2, the exporter's extensions |
| *Importing Assets Using Interchange* | <https://dev.epicgames.com/documentation/unreal-engine/importing-assets-using-interchange-in-unreal-engine> | Could not be confirmed, glTF in a packaged game |
| *Unreal Engine 5.1 Release Notes* | <https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5.1-release-notes?application_version=5.1> | §2, skeletal mesh import |
| *Supporting Screen Readers* | <https://dev.epicgames.com/documentation/unreal-engine/supporting-screen-readers-in-unreal-engine> | §5, the HUD |
| *Unreal Engine 5.9 Release Notes* | <https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes> | §5, the browser target: experimental, WebAssembly and WebGPU, its browser minimums, what it lacks |
| *Packaging your project for WebAssembly* | <https://dev.epicgames.com/documentation/unreal-engine/packaging-your-project-for-webassembly> | §5, the `.wasm` size |
| *Android Quick Start* | <https://dev.epicgames.com/documentation/unreal-engine/android-quick-start> | §5, Android build requirements |
| *iOS, iPadOS, and tvOS Development Requirements* | <https://dev.epicgames.com/documentation/unreal-engine/ios-ipados-and-tvos-development-requirements-for-unreal-engine> | §5, iOS build requirements |
| *Hardware and Software Specifications* | <https://dev.epicgames.com/documentation/unreal-engine/hardware-and-software-specifications-for-unreal-engine> | §5, memory and cores |
| A forum thread of the Unreal 4 years, seen on the re-reading | <https://forums.unrealengine.com/t/why-an-empty-project-weights-about-200mb/474322> | §5, app size |
| Two Bluetooth Low Energy plugins on Epic's store, seen only through a search summary | <https://www.fab.com/listings/15e6727f-5a7a-4367-bad2-19d5ce60fa74>, <https://www.fab.com/listings/94cca1b1-3ea9-47cd-923c-d4a227d1ca15> | §5, Bluetooth |
| Godot's documentation for its Android library | <https://docs.godotengine.org/en/stable/tutorials/platform/android/android_library.html> | §5, hosting |
| GitHub's record of the engine's repository (its `size` field, in KB) | <https://api.github.com/repos/UnrealEngine/UnrealEngine> | §5, CI |

⚠️ **The author's own knowledge ends before this agreement was published.** Everything said about
it here comes from the text as read on the day, and nothing from memory of earlier versions is
relied on.

## 1. The licence

### What ADR 0008 quoted, and where that text is now

ADR 0008 quotes §5(a) of the EULA it read on 2026-09-03, a PDF created in 2022:

> You may not, and may not permit others to, combine, Distribute, or otherwise use the Licensed
> Technology with any code or other content which is covered by a license that would directly or
> indirectly require that all or part of the Licensed Technology be governed under any terms other
> than those of this Agreement (those licenses, the "Non-Compatible Licenses").

followed by the examples: the GPL, the LGPL *"unless you are merely dynamically linking a shared
library"*, and Creative Commons Attribution-ShareAlike.

That PDF is unchanged. **The agreement that governs Unreal Engine 5.9 and later is a different
document**, dated 2026-12-10. In its 39 274 bytes the words *"Non-Compatible"*, *"GPL"*,
*"General Public"* and *"Creative Commons"* do not appear at all.

### The operative words of the agreement of 2026-12-10

**§6, *Other Restrictions on Your Use of the Licensed Technology*** is what remains of the old
clause:

> You may not use the Licensed Technology for any illegal purpose; combine, Distribute or otherwise
> use the Licensed Technology in a manner that would, directly or indirectly, require the Licensed
> Technology to be licensed under any terms other than those of this Agreement; or use the Licensed
> Technology to support a claim by you or any third party that the Epic Code infringes a patent.

**§2, *Using the Licensed Technology*** is new:

> Only the Licensed Technology in your Product is licensed under this Agreement; the rest of your
> Product remains yours to license as you choose, even if it links to, runs with, or is compiled or
> Distributed with Licensed Technology.

**§1** is new: *"Code you write is not Modified Code merely because it calls or links to Licensed
Technology."*

**§3** now lets anybody pass the engine's source on, where the earlier agreements kept it among
licensees: *"You may Distribute the Licensed Technology in source-code format. If you do, you must
provide a copy of this Agreement with the source code and make clear to recipients that they are
only licensed to use the source code as Licensed Technology under the terms of this Agreement."* And:
*"You may not impose any further restrictions on a recipient's exercise of the rights granted under
this Agreement."*

**§8(a)** limits all of this to new versions: *"Each version of the Licensed Technology is governed
by the Unreal Engine End User License Agreement that Epic originally provided with such version,
however you obtain that Licensed Technology."* A product that includes several versions is governed,
for all of them, by the agreement of *"the most recently released version"* used in it.
Epic's forum announcement says the same: versions *"starting with UE 5.9"* are under *"the updated
EULA of Dec 10, 2026"*, and *"The old Unreal Engine Github repo continues to be available under
previous EULA terms."* **A product built only on Unreal Engine 5.8 or earlier is still under the
clause ADR 0008 quotes.**

### What changed, set side by side

| | The clause ADR 0008 quotes (2022 PDF) | The agreement of 2026-12-10 (5.9 and later) |
| --- | --- | --- |
| What is forbidden | Combining with *"any code or other content which is covered by a license that would … require"* | Combining *"in a manner that would … require"* |
| What the test looks at | **The other code's licence**, whatever is done with it | **The manner of the combination** |
| How much of the engine | *"all or part of the Licensed Technology"* | *"the Licensed Technology"* |
| Named examples | GPL, LGPL unless dynamically linked, CC BY-SA | None |
| The rest of the product | Not addressed | *"remains yours to license as you choose, even if it links to, runs with, or is compiled or Distributed with"* the engine |
| The engine's source | To other licensees only | To anybody, under this agreement and no other |

**Inference, labelled as such**: under the old words a GPL-family licence was disqualified by name,
so no arrangement of the code could help. Under the new words the question is whether a particular
combination, distributed in a particular way, would make some licence demand that the engine be
licensed on other terms. That is a narrower test, and it moves the whole question onto what the AGPL
demands of the thing we would ship.

### What did not change: the AGPL's side

Epic can change its agreement. It cannot change ours. Our [`LICENSE`](../../LICENSE), §5(c):

> You must license the entire work, as a whole, under this License to anyone who comes into
> possession of a copy. This License will therefore apply, along with any applicable section 7
> additional terms, to the whole of the work, and all its parts, regardless of how they are
> packaged.

and the paragraph after it:

> A compilation of a covered work with other separate and independent works, which are not by their
> nature extensions of the covered work, and which are not combined with it such as to form a larger
> program, in or on a volume of a storage or distribution medium, is called an "aggregate" … Inclusion
> of a covered work in an aggregate does not cause this License to apply to the other parts of the
> aggregate.

So everything turns on one question: **is the app together with an Unreal renderer one work, or an
aggregate of two?** If it is one work, the AGPL requires the whole of it, engine included, to be
licensed under the AGPL. Nobody but Epic can do that, and EULA §6 forbids arranging things so that
it is required. If it is an aggregate, the AGPL asks nothing of the engine, §6 is not engaged on
its words, and §2 says the rest is ours to license as we choose.

The FSF's own answer to where that line falls opens: *"This is a legal question, which ultimately
judges will decide."* It goes on: *"If modules are designed to run linked together in a shared
address space, that almost surely means combining them into one program. By contrast, pipes, sockets
and command-line arguments are communication mechanisms normally used between two separate programs
… But if the semantics of the communication are intimate enough, exchanging complex internal data
structures, that too could be a basis to consider the two parts as combined into a larger program."*

### (a) A throwaway local proof of concept that is never distributed

What would have to be true:

1. **Somebody accepts the agreement.** Its preamble: *"By downloading or using the Licensed
   Technology, whether directly or through any AI agent or other automated tool or system deployed,
   configured, or initiated by you or on your behalf (an "AI Agent"), you agree to be bound by and
   accept this Agreement."* §8(e) adds that the person is *"responsible for the actions of any such
   AI Agent"*. ⚠️ **So an agent that clones the engine has accepted a contract in the owner's name.**
   Nothing may be downloaded until the owner has decided to accept, and as which legal person.
2. **The engine is 5.9 or later.** Anything earlier is under the old clause.
3. **Nothing is distributed.** The agreement's *"Distribute"* covers making a copy available
   *"publicly or to any other person or entity"* and making *"its functionality available on a
   network"*. AGPL §2 gives the other half: *"You may make, run and propagate covered works that you
   do not convey, without conditions so long as your license otherwise remains in force."* The FSF
   FAQ agrees: *"You are free to make modifications and use them privately, without ever releasing
   them."* **Inference**: a combination nobody else receives makes the AGPL demand nothing of the
   engine, so §6's *"manner that would … require"* is not met. The old clause's flat *"you may not
   combine"* example is gone. **A lawyer should confirm this** (L1 below).
4. **Better: the proof of concept combines no AGPL code at all**, which removes point 3's question.
   An Unreal project that loads our CC0 model files and plays back a **recorded data file** of
   camera positions, rider positions and mesh arrays contains none of our source. On a program's
   output the FSF FAQ says: *"The output of a program is not, in general, covered by the copyright
   on the code of the program."* The Unreal-side code would be written new, and not translated from
   `apps/web/src/game/`, because a translation of AGPL code is a work based on it. Spike 0015 fed
   Godot from the product's own `rideFrame` in the same way, though live and not recorded.
5. **It is not committed here.** A public repository is distribution, and everything under `apps/`
   is AGPL by path (`CLAUDE.md` §3). Spikes 0014 and 0015 kept their code on unmerged branches. An
   Unreal project would have to stay off this repository altogether until the licence questions are
   answered.
6. **No fee.** See *Fees and royalties* below.

### (b) A shipped client

What would have to be true, all of it:

1. **A lawyer has answered whether the shipped thing is one work or two** (L2), for the actual
   design. If one work, either item 2 holds or it cannot ship.
2. **If it is one work: every copyright holder has granted an additional permission under AGPL §7**
   to combine with the engine. The FSF FAQ gives the form of words and the limit: *"Only the
   copyright holders for the program can legally release their software under these terms."*
   [ADR 0025](../adr/0025-app-store-additional-permission.md) did exactly this for the app stores
   while there was one copyright holder, and warned that *"the cheap cure has a clock on it, and the
   clock is the first merged outside pull request."* ⚠️ **ADR 0008 D-3 records the owner's ruling
   that a linking exception is "not on the table … closed."** Whether Epic's change alters that
   ruling is the owner's to say. Whether §6 is satisfied once such a permission exists is L3.
3. **ADR 0015 D-4 is superseded for this one dependency.** *"BUSL, SSPL, CC-BY-NC and 'commercial
   use requires a licence' fail in every closure under every path."* The Unreal EULA is not an
   OSI-approved licence: it carries royalties, seat fees above a revenue line and a ban on
   relicensing. `CLAUDE.md` §3 repeats the rule. **This is a project rule and no lawyer can clear
   it.** It needs a superseding ADR, as do ADR 0008 D-3 and ADR 0026 D-2 (*"No Unreal, no Unity"*).
4. **The renderer's own code is not AGPL.** Anything that links to the engine has to carry a licence
   that does not demand the engine be relicensed. Under this repository's path rule that means it
   cannot live under `apps/`, and under `packages/` it would be an Apache-2.0 package depending on a
   non-OSI engine, which item 3's rule also refuses. Where it would live is itself a decision.
5. **§4's condition on shipping the engine's object code is met**: recipients use it *"pursuant to
   an end user license agreement that explicitly disclaims any representations, warranties,
   conditions, and liabilities related to the Licensed Technology."* Whether the AGPL's own
   warranty disclaimer is enough is L4.
6. **The credits carry §9(a)'s two notices** (*"[Product name] uses Unreal(R) Engine. …"*). The
   Credits screen exists for CC-BY (ADR 0023).
7. **Every third-party component inside the engine is admitted.** §9(b): the engine *"incorporates
   and is bundled with code developed by third parties"* under their own terms, listed in the
   engine's own tree. That list was not read, because reading it means downloading the engine.
   Spike 0014 found nine licences in Godot that ADR 0015 has not ruled on. Expect at least as many.
8. **The project accepts what it stops being.** Today anybody can build the whole app from this
   repository under one licence. With Unreal in it, **every person who builds the app must first
   accept Epic's agreement**, and the shipped app contains a part its users may not relicense.
   ADR 0008 D-3 says of a linking exception that it *"would surrender the property AGPL was chosen
   for"*. That is not a legal question.

### A separate, separately licensed renderer process

This is the design most likely to be an aggregate, and the answer differs by platform.

- **The shape spikes 0014 and 0015 built is not it.** Godot ran as a library inside the app's own
  process, in a view beneath the WebView. The FSF's *"shared address space"* sentence is about that
  shape. It did not matter for Godot, whose MIT licence is compatible with the AGPL either way.
- **What crosses the boundary matters as much as the boundary.** Spike 0014's bridge carried camera
  poses, rider markers and, every 25 m, the frame's road, ground and water arrays with every scenery
  placement. Whether that is *"complex internal data structures"* in the FSF's sense is L2.
- **Android** could run the renderer as a second process, or as a second app. That was not built
  or tested, and how one process draws beneath another's WebView was not looked at.
- **iOS has no such route that is known.** Inference from the platform's design, not from a page
  read today: an iOS app is one process, and app extensions do not draw a full-screen 3D view
  beneath their host. So on an iPad the renderer would be in the app's own process.
- **Two apps in the store** would be the clearest aggregate and the worst product: a rider would
  install two things to see one ride.

### Third-party contributions and dependencies

- **Contributions to the app** stay AGPL under the DCO with no CLA (ADR 0001). Each outside
  contributor becomes a copyright holder whose consent any §7 permission needs. `git shortlog -sn`
  on `main` on 2026-12-22 lists the owner under three spellings, Dependabot and AI-assisted
  commits, which is what ADR 0025 found in September. Whether that is still one copyright holder is
  the owner's to confirm.
- **Contributions to the renderer** would come under whatever permissive licence it carries. If the
  engine itself were ever modified and the change published, §5 gives Epic *"a non-exclusive,
  perpetual, irrevocable, worldwide, fully-paid, royalty-free, transferable and sublicensable
  license"* to it. A proof of concept should modify nothing in the engine.
- **A scripting bridge has its own clause.** §4: *"If you Distribute an integration of a programming
  language other than C++ for the Licensed Technology, the integration must be Distributed in source
  code … free of charge."* Running our TypeScript inside the engine through a JavaScript binding
  would be such an integration.
- **Our assets** carry no licence that demands anything of the engine: CC0-1.0 and CC-BY-4.0 for
  the models and textures, none of them ShareAlike. The map presets are ODbL-1.0.
  [`docs/odbl.md`](../odbl.md) treats our stores as Derivative Databases and a frame drawn from map
  data as a Produced Work. **Inference**: ODbL's share-alike attaches to databases and not to the
  program that draws them, so it asks nothing of an engine. A lawyer should confirm it before
  anything ships (L5).

### Fees and royalties

From the agreement's preamble: *"You may use the Licensed Technology free of charge for
non-commercial purposes … Generally, you will only have payment obligations if (a) you, together
with your corporate group, have annual gross revenue of at least $10 million or (b) more than
$1 million in revenue is attributable to a Product."*

| | The agreement of 2026-12-10 |
| --- | --- |
| Royalty | §21: *"5% of all Royalty Revenue"*; Epic *"may offer one or more programs that reduce the royalty"* |
| What is exempt | §22(b): a quarter under $10,000 for the product, and *"the first $1,000,000 in lifetime gross revenue for each Royalty Product"* |
| A free app | §17(b): no royalty *"if the Products do not directly generate revenue"*. In-app purchases, subscriptions, advertising and sponsorship all count as direct revenue |
| Donations | §22(b)(iv)(d) excludes *"donations for a Product that are not tied to Royalty Product access or in-Royalty Product benefits"* |
| Seats | §19(b): none needed while *"you, together with any entities in your corporate group, have generated less than $10,000,000 in gross revenue over the last 12 months"* |
| A release form | §20: before distributing *"a Royalty Product that will generate revenue, or any Engine Product"*. A free app that earns nothing is neither |

**So for a free app from a small publisher the engine costs nothing**, and ADR 0036 D-7's bar on a
paid prerequisite is not engaged by the fee. ⚠️ A hosted service that charged for access to rides
would be *"revenue attributable to any Product access"* under §17(b)(i). Whether a self-hosted
instance's costs, or any future paid hosting, would count is L6.

### What needs a lawyer

Nothing in this section is a legal conclusion. Each of these is a question for counsel, in the
order they would block work:

- **L1.** Does a private combination that is never distributed engage EULA §6? It only gates a
  proof of concept that combines AGPL code, and §(a) item 4 avoids the question.
- **L2.** For a named design, is the app together with the renderer **one work or an aggregate**
  under AGPL §5? Same process or separate, and given what crosses the bridge.
- **L3.** If one work: does an AGPL §7 additional permission from every copyright holder satisfy
  §6, given §2's *"yours to license as you choose"*?
- **L4.** Does the AGPL's warranty disclaimer meet EULA §4's *"end user license agreement that
  explicitly disclaims"*, or does it need a separate notice, and is that notice a *"further
  restriction"* under AGPL §10?
- **L5.** Does shipping ODbL map data, or CC-BY-4.0 models, beside the engine raise anything under
  §6?
- **L6.** Which of this project's possible income (donations, a hosted instance) is *"directly
  generated"* revenue under §17(b) and §22?
- **L7.** Who is the contracting party if the owner accepts, and does §12's indemnity change the
  answer?

### Does anything found meet ADR 0008's condition for reopening Unreal?

**Yes, for the question. No, for the answer.**

ADR 0008 D-3 ends: *"the only thing that reopens Unreal or Unity is a change to their terms, not a
change of mind here."* Epic's terms changed on 2026-12-10, and the clause D-3 rests on is not in the
agreement that governs 5.9 and later. **That is the event the sentence names.** It applies to
Unreal only, and only from 5.9. Unity is untouched.

It does not reverse D-3. D-3 is an accepted decision and an owner's ruling, and reversing one needs
a superseding ADR (ADR 0013 D-3). What has changed is that *"foreclosed, and nothing this project
can do cures it"* is no longer shown by the quoted clause. It now depends on L2 and L3, on the
owner's standing ruling against a linking exception, and on ADR 0015 D-4. Any one of those keeps
Unreal out.

## 2. Our models

### What the realistic world ships

Counted on `main` at `a1f700d7` from [`ASSETS.toml`](../../ASSETS.toml) and the files themselves.
`apps/web/public/realistic/` is 37.8 MiB (39.6 MB).

| What | Count | Format | Licence | Where it came from |
| --- | --: | --- | --- | --- |
| Trees, shrubs, a boulder, roadside objects | 24 `.glb` | glTF 2.0 binary | CC0-1.0 | Poly Haven scans, and trees made by the pinned EZ-Tree generator (MIT) wearing ambientCG scans |
| Riders: `rider.glb`, `rider_female.glb`, `rider_pack.glb` | 3 | glTF, skinned, 24 bones | CC0-1.0 | MakeHuman, through `process_rider.py` |
| `people.glb`, `field_life.glb`, `cars.glb`, `downtown_kit.glb` | 4 | glTF | CC0-1.0 | MakeHuman; modelled here from numbers; itch.io packs |
| Houses and a shop | 13 `.glb` | glTF, geometry only | **CC-BY-4.0** | Two Sketchfab authors, credited on the Credits screen |
| Surface, bark, leaf, atlas and impostor textures | 72 `.ktx2` | KTX2: Basis ETC1S for colour, UASTC for normals | 68 CC0-1.0, 4 **CC-BY-4.0** | Poly Haven and ambientCG photographs, and maps *"drawn from arithmetic"* here |
| The sky | 1 `.hdr` | Radiance HDR, 2k | CC0-1.0 | Poly Haven |
| The pack's riders | `rider_pack_vat.bin` | **Our own layout**: half-float positions and normals at 32 crank angles | CC0-1.0 | `rider-pack.ts` |
| The stylised world | 26 `.glb`, 2 `.png` | glTF with PNG textures | CC0-1.0 | Kenney |

Read from the `.glb` files' own headers:

- **11 of the 44 realistic `.glb` files list `KHR_texture_basisu` under `extensionsRequired`**, and
  hold 38 embedded KTX2 pictures. An importer without that extension must refuse the whole file.
  Two list `KHR_texture_transform` as required.
- **Four files are skinned. Two carry an animation, and it is one clip each, named `crash`.**
  **There is no pedalling clip anywhere.** The rider pedals because TypeScript aims every bone each
  frame from `bicycle.ts` §`riderJoints`.

### Does it import, and with what loss?

| Asset | Into Unreal | Loss or rework |
| --- | --- | --- |
| `.glb` meshes with plain materials | **Documented.** *"You can import glTF Assets into Unreal Engine the same way you import other Assets"*, as `.gltf` or `.glb`, through the editor (*Importing glTF Files*, *glTF File Format Support in Unreal Engine*, 5.9) | The two glTF pages describe an **editor import**. Epic's Interchange page does describe importing at run time in a cooked application, and says its Blueprint route does not support skeletal mesh or animation data; whether that loads our glTF was not tried (see *Could not be confirmed*). Planned as an editor import, models become Unreal's own asset files at build time, a second copy of the set |
| The 11 `.glb` that require `KHR_texture_basisu`, and the 72 loose `.ktx2` | ⚠️ **Could not be confirmed.** Epic's page lists the extensions its *exporter* writes, and Basis is not among them; it gives no list for the importer | **Assume not.** Our pipeline encodes KTX2 as its last step (`apps/web/tools/realistic/encode-ktx2.ts`), so the pictures exist as PNG or JPEG one step earlier. Re-exporting is a pipeline switch and re-authors nothing. Unreal would then be expected to compress for the device itself, which was not checked. **Not run** |
| Skinned riders | Skeletal mesh and animation import from glTF is documented in the 5.1 release notes | **The pose is the cost.** Spike 0015 imported `rider.glb` into Godot and drew it *"standing in its A-pose at the bicycle's origin"*, and the owner found it poor. Parity means porting `riderJoints` and the split lean, or sending posed bones over the bridge every frame |
| The `crash` clip | As an animation sequence, by the same documentation | `RealisticRiderBelt` blends the body toward the clip by the crash's share, and that blend is TypeScript |
| `rider_pack_vat.bin` | **No importer: the layout is ours** | A reader and a material written new, or the engine's own instanced skinning |
| `farm_field_2k.hdr` | Not checked today | Our lighting solves the sky's strength at load (`realistic-light.ts`). Spike 0015 worked Godot's convention out by hand and may have been off by a constant |
| CC-BY-4.0 houses and maps | The licence allows any use with credit | The credit must ship: the Credits screen, in whatever draws it |

**On licence, every file may be used in Unreal**: CC0-1.0 asks nothing, CC-BY-4.0 asks for credit,
and none is ShareAlike. The 2022 clause named CC BY-SA and we ship none.

### What has no file to import

This is the larger part of the world. `apps/web/src/game/` holds 157 non-test TypeScript modules,
and these make geometry from numbers every ride:

- **The road, the ground, the far hills, water, bridges and rail**, from the rider's own route and
  streamed elevation and map tiles.
- **Buildings**: mapped footprints raised into walls and roofs (`footprint-buildings.ts`), buildings
  from numbers (`buildings.ts`), facades and their kit (`facade.ts`, `facade-kit.ts`).
- **Six tree and bush species grown at load** (`grown-trees.ts`: *"a new species cannot be a new
  file. It is NUMBERS"*).
- **The bicycle** (`bicycle.ts`), **street furniture and signs**, cross streets and nearby streets.
- **Every placement**: `scatter.ts` decides where scenery stands.
- **The look of every surface.** `three-renderer.ts` is 34 684 lines. It names `onBeforeCompile`,
  three.js's hook for splicing GLSL into its own shaders, on 71 lines, and builds four
  `ShaderMaterial`s. Spike 0024 counted 14 patches and 548 lines of GLSL in October, when the file
  was 13 278 lines. None of it is portable: each would be authored again as an Unreal material.

Spikes 0014 and 0015 show the only way this content reaches a native renderer without a second
implementation of the world: **TypeScript keeps computing it and sends arrays over a bridge**. That
is what *"two renderers, one placement"* meant there. It is also what the licence question L2 is
about.

## 3. Graphics

### What Unreal's renderers offer on our targets

From Epic's *Mobile Rendering Features Reference* for 5.9, whose columns are *Mobile Forward
(OpenGL ES 3.2, Metal, Vulkan, Switch)* and *Mobile Deferred (Metal, Vulkan, Switch)*:

| Feature | Mobile Forward | Mobile Deferred |
| --- | --- | --- |
| **Nanite** | **No** | **No** |
| **Virtual shadow maps** | **No** | **No** |
| **Lumen**, software or hardware ray tracing | **No** | **No** |
| Temporal Super Resolution | No | No |
| Volumetric clouds, convolution bloom, cinematic depth of field, motion blur | No | No |
| Cascaded shadow maps | Yes | Yes |
| Distance field shadows, mesh distance fields | Yes\* | Yes\* |
| Screen-space reflections, volumetric fog | Yes\* | Yes\* |
| Temporal anti-aliasing, FXAA | Yes | Yes |
| MSAA | Yes | No |
| Sky atmosphere, planar reflections, reflection captures, decals, standard bloom, mobile depth of field | Yes | Yes |

*"Yes\*"* is the page's own mark: *"supported, but may require some prerequisites or additional
setup."*

There is a second path, the **desktop renderer on mobile**. Epic's page for 5.9 calls it
*"considered Beta in terms of feature readiness"* on iOS and *"considered experimental"* on Android
Vulkan, says *"The desktop renderer has a high resource cost"*, and says: ***"We do not recommend
using it for shipped projects."*** Lumen rides on it: *Using Lumen Global Illumination on Mobile*
is marked Experimental, names Samsung Xclipse 9xx, Adreno 7xx and Mali G7xx, says *"we do not
recommend shipping projects with it yet"*, and says ***"Lumen currently does not work on
iOS/tvOS/iPadOS devices."*** Neither page says Nanite or virtual shadow maps run on a phone or a
tablet.

### The three features, one by one

| | A mid-range Android tablet | An iPad |
| --- | --- | --- |
| **Nanite** | Not on the mobile renderer. Not confirmed on the experimental desktop path | Not on the mobile renderer. Not confirmed on the Beta desktop path |
| **Lumen** | Not on the mobile renderer. Experimental on the desktop path for three GPU families, not recommended for shipping. The tablet spikes 0014 and 0015 measured on has a Mali-G710, which is in the named family | **No**, by Epic's own sentence |
| **Virtual shadow maps** | Not on the mobile renderer. Not confirmed elsewhere | Not on the mobile renderer. Not confirmed elsewhere |

### So what would look better?

**Inference from the tables; nothing was drawn or looked at.**

- **Whole-scene sun shadows.** In our world today *"the scenery neither casts nor receives"* a
  shadow map: one rung casts the riders' shadows and nothing else (`three-renderer.ts`
  §`setCasting`, ADR 0026 D-9). Cascaded shadow maps are on both mobile renderers. This is the
  largest visible difference on offer, and **spike 0015 already measured that the tablet can afford
  it in a native renderer**: in a five-minute run of the same test route (§4), Godot held 60 Hz
  with whole-scene sun shadows at a GPU clock of 657 MHz, under three.js's unshadowed 708.
- **Anti-aliasing.** Spike 0024 found temporal anti-aliasing took three.js on WebGPU from 59 to 48
  frames a second on the tablet, and ambient occlusion to 40. Whether Unreal's mobile TAA or MSAA
  fits the same budget is unmeasured.
- **Reflections and fog**, each marked as needing setup, each with a cost nobody has measured here.
- **Tooling, not pixels.** An editor, a material graph and a lighting workflow. Real for a person
  authoring a fixed level. Our world is generated from a rider's own route at run time, so there is
  no level to author.

**What it would not be** is the look of the app ADR 0026 says the owner photographed, which is
built on Unreal. ADR 0026 already says it: *"The honest ceiling is a good-looking mobile game, not a desktop title."* On the
mobile renderer that sentence holds for Unreal too.

## 4. Frame rate

### What limits us today

| Limit | Recorded |
| --- | --- |
| **The display** | The tablet is 60 Hz. The top rungs *"draw at the display's rate — 60 Hz on the tablet, and never above it"* (validation 0002) |
| Do we reach it? | **Yes, on one test route, on the dates measured; not shown for the routes riders use today.** Every recorded 20-minute run of the realistic world on the product's three.js renderer (`WebGLRenderer`) is the test page `realistic.html` with no HUD panels, looping one fixture route (`realistic/route.ts` then, `apps/web/src/demo/synthetic-road.ts` §`realisticRoute` now). The two spikes held the top rung and rode it from 2 550 m at 9 m/s: 59.57 fps, present p99 16.75 ms, 0.12 % of intervals over 20 ms (spike 0015, 2026-09-26), and 59.55 fps, p99 16.73 ms, 0.24 % (spike 0024, 2026-10-11, a lighter frame: 196 050 triangles against 266 742). Shorter readings differ: 57–59 fps on the Android test tablet on 2026-11-29 (ADR 0108, not a soak), and about 5 fps on `main` on 2026-11-08 (ADR 0068 D-2, which names neither the device nor the route). On the owner's phone, *"59–60 fps: median 16.7 ms, p99 21.5–24.7 ms"* (validation 0002 Part AK, 2026-11-06). **No frame measurement recorded in `docs/` names a built-in route** |
| **GPU headroom** | Thin. The GPU clock averaged 708 MHz in spike 0015 and 795 MHz in spike 0024, where temporal anti-aliasing ran *"with the GPU's clock pinned at its top step"* and cost 11 frames a second |
| **CPU** | 163 to 175 % of a core across the app and the WebView's renderer process, which builds a whole frame for every one drawn on the JavaScript thread BLE notifications also land on (ADR 0008 D-2) |
| **The WebView** | Not shown to be the limit. Spike 0024: *"The renderer's API is not what limits this scene on this tablet"*; WebGPU moved the GPU clock by 1.3 % |
| Heat | Thermal status 0 on every recorded run. Since #2289 the quality ladder ignores heat by the owner's ruling |

⚠️ **Four gaps in our own record.** The newest 20-minute tablet pair in `docs/` is from
2026-10-11, and the renderer has grown from 13 278 to 34 684 lines since, so **that today's `main`
still holds 60 Hz for 20 minutes on the tablet could not be confirmed from the repository**.
**Every 20-minute three.js run is of one fixture route**, so none of them speaks for a built-in
route, a city or a ride with the HUD on. **The only iPad reading is a short one**: 55–60 fps at a
render scale of 0.67 on 2026-11-29 (ADR 0108), not a soak. And nothing has been measured on
ADR 0008 D-4's floor device, which spike 0015 called *"the one place a 30 % GPU margin would decide
something."*

### Would Unreal be higher?

- **On a 60 Hz tablet, where three.js already draws 60: no.** There is no higher rate to reach.
  That is shown for one test route only. Where a route falls short of 60, whether Unreal would
  draw more frames is unknown. Epic's own page defines frame pacing as restricting an application
  *"to rendering frames at a lower framerate than a device's native refresh rate."*
- **On a 120 Hz iPad: unknown for both renderers.** Epic documents a setting that *"allows 120Hz on
  iOS devices"*. Whether our WebView is offered 120 Hz, and whether either renderer could fill it
  with this scene, has no measurement behind it.
- **Headroom is the real question**, and the only evidence is Godot's. Over 20 minutes on the
  same test route it ran the GPU clock 30 % lower (494 against 708 MHz), used 0.7 of a core less
  CPU and ended 1.8 °C cooler. Two cautions from that file still apply. The CPU saving *"is
  structural"*: a native side interpolates 20 Hz steps where three.js builds every frame, and a
  three.js renderer fed the same way would recover part of it. And the GPU gap *"was not
  attributed"*: Godot sampled compressed textures while three.js sampled decoded ones. **three.js
  has sampled compressed KTX2 since 2026-09-27** (ADR 0026's amendment), and the comparison was
  never run again.
- **Published figures.** None that applies was found. Epic's mobile pages give no frame rates. Its
  Lumen page says only that the desktop renderer *"incurs a significant performance cost"* and Lumen
  more. **This file predicts no number for Unreal.**

## 5. What is involved

| Part | Today | With an Unreal renderer |
| --- | --- | --- |
| **Bluetooth trainer control** | TypeScript in the WebView over the Capacitor BLE plugin; `packages/sensors`; a safety boundary (`CLAUDE.md` §6) | **Must not move.** There are third-party BLE plugins on Epic's store, whose licences were not read; whether the engine has a BLE client of its own could not be confirmed. It stays in the WebView, which fixes the shape: **a hybrid, as in spike 0014** |
| **The DOM HUD and its accessibility** | DOM over the canvas; the §4e gate | **Must stay DOM.** Epic's *Supporting Screen Readers* page for 5.9 is marked **Experimental**, covers Windows and iOS VoiceOver, and does not mention Android TalkBack. Spike 0014 needed two lines to keep Godot's view out of the accessibility tree; the equivalent for Unreal is unknown |
| **Hosting the engine beneath the WebView** | Not applicable | ⚠️ **Could not be confirmed.** Godot publishes an Android library and a fragment for exactly this. No Epic page read today describes Unreal as a view inside another Android activity, or the reverse |
| **The TypeScript simulation** | 20 Hz physics, the ride, the bots | Stays. Steps at 20 Hz and geometry windows cross a bridge. Spike 0014 measured that bridge: lossless, p95 about 5 ms, but the geometry window cost the JavaScript thread 40–45 ms every 25 m |
| **Streaming map data** | Range reads, decoding and meshing in TypeScript and workers | Stays in TypeScript; the arrays cross the bridge. The Unreal side builds meshes from arrays at run time, by a route that was not looked up |
| **The web client and the demo** | The same three.js renderer | ⚠️ **Cannot move.** 5.9's browser target is experimental, on WebAssembly and WebGPU (*"Chromium 133"* and *"iOS 27"* as browser minimums), with a `.wasm` of 140 MB for the Third Person template (26 MB compressed), and no Nanite, virtual shadow maps or hardware ray tracing. **So three.js stays, and there are two renderers for good** |
| **App size** | The realistic set is 37.8 MiB | **No current figure found**; the only numbers are forum posts from the Unreal 4 years. Godot's library added 69.6 MiB to the arm64 APK (26.1 MiB compressed), which tripped spike 0014's K6 |
| **Build machines** | A laptop; Node and Gradle | Android: Android Studio, NDK r27c, SDK 35, JDK 21. iOS: macOS 15 and Xcode 26. These are the 5.8 values on pages titled 5.9. Epic's hardware page recommends 32 GB of RAM and calls *"at least 12 to 16 cores … a practical local-compile baseline"* |
| **CI** | Standard GitHub runners only (`CLAUDE.md` §8) | ⚠️ **Very probably not possible.** `ubuntu-latest` and `windows-latest` have 4 CPUs, 16 GB and **14 GB of disk**; `macos-latest` has 3 CPUs and 7 GB. GitHub reports the engine's repository alone at about 6.2 GB before a build. **Inference, not tried.** Larger runners are charged and are banned here |
| **The gates** | Browser gate, wiring gate, accessibility gate, `three-seam.test.ts` | *"A native renderer is invisible to the browser gate"* (spike 0014). A second renderer needs gates of its own, on a device |
| **iOS** | Capacitor, in progress (epic #15) | A Mac to build; Lumen never; the desktop renderer is Beta; one process, so the licence question is at its hardest there |
| **Every contributor** | Clones and builds | Accepts Epic's agreement first |

### The smallest honest proof of concept

**Not started, and not recommended yet.** This is what it would be, written down so that nobody
designs it afterwards around a result.

**Before anything is downloaded** (preconditions, not measurements):

- **P1.** The owner has decided to accept the agreement, and as whom (§(a) item 1).
- **P2.** The owner has said that superseding ADR 0015 D-4 for an engine is something they would
  consider. If it is not, no result can lead anywhere, and the work should not start.
- **P3.** The proof of concept combines no AGPL code (§(a) item 4) and is kept off this repository.

**Stage 1: can it draw our world, and is it better?** A standalone Android app, arm64 only, on the
tablet spikes 0014 and 0015 used, on a released 5.9 engine with nothing in it modified, using the
**mobile** renderer. It draws spike 0015's six classes (sky, road and ground, near vegetation, far
trees, structures, rider) from our committed files re-exported with plain pictures, driven by a
recorded file of steps and geometry windows from the product's own `rideFrame`. The baseline is
today's `main` in three.js on the same route at the same resolution, with spike 0015's instruments:
SurfaceFlinger present intervals, GPU clock, thermal status, CPU and memory.

**Stage 2, only if stage 1 passes every condition:** the same renderer beneath the transparent
WebView with the DOM HUD on top, fed live.

**The kill criterion, stated before measuring.** Any one of these ends it. Spike 0015's two rules
bind every line: a run length stated is the run length measured, and unmeasured is not a pass.

| # | Kill condition | Why this line |
| --- | --- | --- |
| U1 | **It cannot be built from released parts.** A released 5.9 engine, unmodified, does not produce an arm64 Android package that draws, from a scripted build on a clean machine | Spike 0014's K1. A modified engine is a second product, and a published change grants Epic a licence to it (§5) |
| U2 | **It cannot draw our files.** Any of the six classes is not drawn from the committed set through a recorded script, or something had to be re-authored by hand, or fewer than 80 % of three.js's triangles are drawn | Spike 0015's K9 and K10 |
| U3 | **The rider is not at parity.** The rider is not seated, holding the bars and pedalling in the pose the product computes | Spike 0015 passed its K9 with a rider the owner found poor. That must not pass twice |
| U4 | **It is not measurably better.** Over a 20-minute pair it does **none** of: (a) a mean GPU clock at least 25 % lower than three.js **with today's KTX2 textures**; (b) a skin at least 2 °C cooler at the end, or a lower thermal status; (c) the display's rate (present p90 ≤ 17.5 ms) **with whole-scene sun shadows and anti-aliasing on**, at a mean GPU clock no higher than three.js's without them | Spike 0014's K4, with (a) now against compressed textures, the comparison spike 0015 could not make |
| U5 | **It is worse where a rider feels it.** Its share of present intervals over 20 ms is more than 0.10 of a percentage point above three.js's, or it reaches a higher thermal status | Spike 0015's K5 had no tolerance and tripped on 0.07 of a point, about 50 frames in 72 000. The tolerance is set here, in advance |
| U6 | **The cost is out of proportion.** The arm64 APK grows by more than 60 MiB, or memory while riding exceeds three.js's by more than 400 MiB, or the first drawn frame is more than 3 s later | Spike 0014's K6, unchanged. ADR 0008 D-4's floor is a 3 GB phone |
| U7 | **It has no route to a gate.** The package cannot be built on a standard GitHub-hosted runner, and no other repeatable check is proposed in its place | `CLAUDE.md` §8. A renderer no gate can see is how a regression ships |
| U8 | **A licence in the shipped binary is not admissible.** Any third-party component is copyleft, or is one the owner will not rule on | Spike 0014's K8. ⚠️ **The engine's own agreement trips ADR 0015 D-4 today, as written.** That is P2, and it is why P2 comes first |
| U9 | *(Stage 2)* **The DOM HUD loses its input or its accessibility**: a tap does not reach a DOM control, or with TalkBack on the tree is anything but the DOM | Spike 0014's K2 |
| U10 | *(Stage 2)* **The bridge cannot carry the steps**: over at least ten minutes, p95 over 50 ms, or more than 1 % of steps more than 50 ms late | Spike 0014's K3, which Godot tripped in spike 0015 and left unmeasured as written in spike 0014 |

**What does not kill it, said now**: the iPad not being reached, though then nothing may be said
about the iPad; a different-looking scene with the same placement; and Nanite, Lumen and virtual
shadow maps being absent, because §3 already says they are.

## 6. The same goal by other routes

The goal is a better-looking world at the frame rate we have, or the same world with more headroom.

| | Stay on three.js | Godot beneath the WebView | Unreal beneath the WebView |
| --- | --- | --- | --- |
| **Licence** | MIT. Nothing to decide | MIT, compatible with the AGPL in one process. Nine permissive licences inside it await an ADR 0015 ruling (K8) | A proprietary agreement. A lawyer (L2 to L7), the owner's ruling on a linking exception, and ADRs 0008 D-3, 0015 D-4 and 0026 D-2 superseded |
| **Fees** | None | None | None for a free app from a small publisher; 5 % above $1,000,000 of a product's revenue |
| **Visual gain** | Whatever fits a thin GPU margin. Whole-scene shadows are unmeasured. WebGPU's temporal anti-aliasing and ambient occlusion were measured and do not fit | Whole-scene sun shadows, **measured to fit** at 60 Hz in a five-minute run of one test route. The rider was not at parity | The same class as Godot's on the mobile renderer, by Epic's table. Nothing measured. Nanite, Lumen and virtual shadow maps: no |
| **Frame rate** | 60 Hz on the tablet, held for 20 minutes on one test route; not recorded for the built-in routes | 60 Hz, held on the same route; GPU clock 30 % lower, not attributed | Unknown. No higher than the display |
| **Web client** | The same code | three.js kept; two renderers | three.js kept; two renderers |
| **Effort** | Incremental, inside epic #615 | A second renderer and a bridge. An agent built each spike headless in a day from published parts | A second renderer and a bridge, on a far larger engine. No published library for hosting it in an Android app was found, CI very probably cannot build it, and every builder accepts an agreement |
| **Known to trip** | Nothing | K3, K5, K6 and K8 in spike 0015 | P2, and U8 as written, before a line of code |
| **Standing ruling** | The course the owner chose | The owner ruled against a native world renderer on 2026-09-26 (#434) | The same ruling, and ADR 0008 D-3 |

**Inference**: on every row where something has been measured, Godot already supplies the evidence
an Unreal proof of concept would be built to find, under a licence that raises no question. Where
Unreal would differ in kind (Nanite, Lumen, virtual shadow maps), Epic's own documentation says the
difference does not reach a tablet or an iPad in a form it recommends shipping.

## Could not be confirmed

| What | What would settle it |
| --- | --- |
| That the agreement text in the public repository is the text on Epic's site | Open `https://www.unrealengine.com/eula/unreal` in a browser. Check the date line and §6 against the quotations here, or compare the digest |
| That the `UnrealEngine` GitHub organisation is Epic's | Epic's page `https://www.unrealengine.com/ue-on-github`, which answered 403. GitHub does not mark the organisation verified. It was created in 2014 and links to `unrealengine.com`, and Epic's forum announcement of 5.9 points to it |
| What Epic's own FAQ says about copyleft code under the new agreement | `https://www.unrealengine.com/faq`, 403 today. A search summary says the FAQ keeps the engine under the EULA and leaves a developer's own code theirs to license; that is a summary of a summary |
| Whether Unreal's glTF importer reads `KHR_texture_basisu`, or imports `.ktx2` textures | Epic's Interchange import reference, or one import of one file, which needs the engine |
| Whether glTF can be loaded in a packaged game | The same reference. Epic's Interchange page documents runtime import in a cooked application and says its Blueprint route does not support skeletal mesh or animation data; neither was tried |
| The licences of the third-party software inside the engine | The engine's own licence folder (§9(b)), which needs the engine |
| A current minimum APK size | Measurement only |
| Whether Unreal can be hosted as a view in another Android activity, beneath a WebView | Epic's Android documentation, or the proof of concept's stage 2 |
| Whether Nanite or virtual shadow maps run on the desktop renderer on a phone or a tablet | Epic's Nanite and shadow pages for 5.9; the two pages read do not say |
| Any published Unreal frame figure for a mid-range tablet | None found on Epic's pages |
| Whether today's `main` still holds 60 Hz for 20 minutes on the tablet, and whether it does on a built-in route | A run of validation 0002's soak, and the same on a built-in route |
| A sustained frame figure on an iPad, and whether its WebView is offered 120 Hz | A device run; `docs/` holds only a short reading, 55–60 fps at render scale 0.67 (ADR 0108) |
| How much of Godot's 30 % was texture compression | The same pair again, now that three.js samples KTX2 |
| Whether an agent can author and import an Unreal project headless, as it did Godot's | Not looked up |
| Whether the engine has a Bluetooth Low Energy client of its own | The engine's plugin list, which needs the engine |
| Whether iOS allows any second-process renderer | Apple's documentation; stated here as inference |

## Recommended next step

**Record the changed fact, and do not build an Unreal proof of concept yet.**

1. **Record that ADR 0008's quoted clause is out of date**, so that nobody re-derives *"foreclosed"*
   from a PDF that is still being served. The form ADR 0013 allows is a dated entry appended to
   ADR 0008's `## Amendments`: a statement of fact in the body has become false for Unreal Engine
   5.9 and later, and D-3 is not reversed by it. That is its own issue and needs the owner's
   acceptance. This spike edits no ADR.
2. **Do not start the proof of concept**, for four reasons that do not depend on a lawyer:
   - What would make Unreal look different in kind is not offered on our targets (§3).
   - In the recorded 20-minute runs of one test route the tablet already draws at its display's
     rate (§4), and nothing published shows Unreal doing better where a route falls short of it.
   - The headroom a native engine buys has been measured with Godot, under MIT (none to speak of on
     the stylised world, a 30 % lower GPU clock on the realistic one), and the owner ruled against a
     native renderer with those numbers in hand.
   - The web client cannot move, so it would be a second renderer for good (§5).
3. **If the goal is a better-looking ride on the tablet, the cheapest informative measurement is
   whole-scene shadows in three.js.** Spike 0014 names it as never run, and it is the one feature
   every native route offers that our world does not draw. It belongs to epic #615 and needs no
   licence, no new engine and no ruling reversed.
4. **If the owner wants Unreal kept alive as an option**, the order is: the decisions below, then a
   lawyer on L2 and L3, then P1 to P3, then stage 1. Not the other way round: stage 1 can pass every
   measurement and still lead nowhere if P2's answer is no.

### The decisions that are the owner's

1. **Would a non-OSI engine ever be admitted?** (ADR 0015 D-4, `CLAUDE.md` §3.) If not, this stops
   here whatever a lawyer says. *Recommendation: decide this first; it costs nothing.*
2. **Is a linking exception back on the table?** ADR 0008 D-3 records that it is *"closed"*.
   ADR 0025's clock, the first merged outside contribution, has not yet run out but will.
   *Recommendation: leave the ruling as it stands unless decision 1 is yes.*
3. **Is the question worth a lawyer's time?** L2 and L3 are the two that decide a shipped client.
   *Recommendation: only if decisions 1 and 2 are both yes.*
4. **Will the owner accept Epic's agreement** to run a local proof of concept, and as which legal
   person? No agent may download the engine before that. *Recommendation: not yet.*
5. **Is the ruling of 2026-09-26 against a native world renderer reopened at all**, for Unreal or
   for Godot? *Recommendation: no new evidence here argues for it; the licence fact changed, the
   measurements did not.*
6. **Should the amendment in step 1 be filed?** *Recommendation: yes.*

### The owner's ruling, 2026-12-22

Given [on #4617](https://github.com/openzigs/onyourleft/issues/4617#issuecomment-7948059281) on
the draft of this file. The recommendations above are left as written; this is what was decided.

| Decision | What the ruling says |
| --: | --- |
| 1 | An engine that is not open source is **not ruled out in principle**. ADR 0015 D-4 stands as written until an ADR says otherwise |
| 2 | Not addressed |
| 3 | **No lawyer** |
| 4 | **No licence accepted and no proof of concept** |
| 5 | Unreal is **not pursued**: with no clear graphics gain and no higher frame rate, above all on tablets, there is no point. The work on looks goes to three.js, starting with [#4618](https://github.com/openzigs/onyourleft/issues/4618). Godot is not addressed |
| 6 | Not addressed |

The ruling changes no ADR: ADR 0008 D-3 also stands as written. What would reopen the question is
new evidence of a real gain in looks or frame rate on a tablet.
