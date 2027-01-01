// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the realistic world may cost — [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md)
 * D-6, written into source beside `quality.ts` with a test, because *"a budget
 * in a comment is not a budget"*.
 *
 * ## Where every number comes from — #457's windows, then the soak
 *
 * D-6 says the numbers are **measured by #457 before deciding**. #457's device
 * run was the first measurement: the owner's Pixel Tablet on 2026-09-22,
 * posted on #471 — every configuration held the 60 Hz vsync in a **30-second
 * window**; all-on at full resolution drew 45 calls and about 252 000
 * triangles and put the GPU at 10 ms at the 50th percentile and 19 ms at the
 * 90th (against 3 and 14 for the product as it was), with an estimated
 * 355 MiB of textures of which the trees were about 187 MiB and 2K surfaces
 * 128 MiB. Thermal status stayed 0. A 30-second window says the GPU fits and
 * nothing about a device that has been working for a quarter of an hour, so
 * every figure below was set well inside it rather than at it:
 *
 * - **Textures at less than half** the all-on estimate (160 MiB against 355),
 *   by taking the two levers that run itself named — 1K surfaces rather than
 *   2K, and trees at 512 px with their roughness maps dropped — and nothing
 *   else.
 * - **Triangles at about 1.2 times** the all-on count, and bounded by the
 *   near-mesh caps below rather than by the scenery density. Since
 *   [#476](https://github.com/openzigs/onyourleft/issues/476) **both realistic
 *   rungs draw at the display's rate** by the owner's ruling (`quality.ts`
 *   §`QUALITY_LADDER`), so the 16.7 ms frame is the budget these figures
 *   answer to and no figure here leans on a cap.
 *
 * ## ⚠️ Re-set from the twenty-minute soak — #475, and every number stands
 *
 * `docs/validation/0002-android-shell-and-game.md` Part Z is the soak D-6 was
 * waiting for, run on the same tablet on **2026-09-23** with a debug APK built
 * from `main` at `0530883`, at these figures exactly: every one of the
 * nineteen captured minutes on the realistic TOP rung at the display's rate,
 * 32 to 37 draw calls, zero stalls, thermal status 0 throughout, and over
 * 72 275 frames **GPU 5 / 8 / 12 ms** at p50 / p90 / p99 — p90 under half the
 * 16.7 ms frame, with the GPU sensor flat at 51–56 °C. #475 asked for these
 * constants to be re-set from that run, and the answer is that **none moves**:
 *
 * - **Nothing is raised**, although the soak left headroom. The run is ONE
 *   tablet, on charge, in a cool room; D-3 keeps the stylised world the
 *   default until a device CLASS is measured, and ADR 0008 D-4's floor device
 *   — 3 GB — has never run this at all. A budget raised on the evidence of the
 *   best device there is would be a budget for that device.
 * - **Nothing is lowered**, because nothing failed: the top rung held for the
 *   whole soak and the ladder never had to leave it.
 * - ⚠️ **Memory is the finding, and it is recorded rather than acted on.** The
 *   driver held **310 MiB** under `GL mtrack` at minute 10, about 2.3 times
 *   the 136 MiB this file's arithmetic estimates for the committed set
 *   ({@link REALISTIC_TEXTURE_MEMORY_BYTES}). The estimate counts texture
 *   images and their mipmaps; the driver's figure also holds the 2560 × 1600
 *   render targets and every vertex buffer, and the run did not separate them.
 *   So the 160 MiB ceiling stays a ceiling on what the SET may ask for — the
 *   one thing a pipeline recipe can change — and is not a claim about what a
 *   device holds. Separating the driver's figure is the next device run's.
 *
 * `realistic-budget.test.ts` reads every committed realistic file back off
 * disk and holds it here, so a pipeline recipe that asks for more fails before
 * it ships.
 *
 * ⚠️ **Per renderer.** These are three.js numbers (D-6's closing note): a
 * native renderer, if #434 adopts one, has its own.
 */

import type { SceneFrame } from './port';
import type { RealisticVegetationKind } from './realistic-assets';
import type { TreeLevels } from './tree-levels';

const MEBIBYTE = 1024 * 1024;

/**
 * The largest side any committed realistic texture may have: **2048** — D-6's
 * hard ceiling, decided in the ADR rather than here. 4K and 8K source maps are
 * downsized by the pipeline and never committed at source resolution.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export const REALISTIC_TEXTURE_CEILING_PIXELS = 2048;

/**
 * The largest side a texture of each class may have, inside that ceiling.
 *
 * - `sky` 2048 — the equirectangular HDR, the size the owner looked at;
 * - `surface` 1024 — #457's device run put 2K surfaces at 128 MiB and 1K at 32;
 * - `model` 512 — every map inside a tree, shrub or rock GLB;
 * - `impostor` 2048 — the strip is eight 256-pixel frames side by side;
 * - `structure` 512 — #475: a structure's photographic surfaces, colour and
 *   normal, downsized by the pipeline. A wall a rider passes at 10 m fills
 *   about a tenth of the screen's height, and 512 px over Poly Haven's 2 m
 *   repeat is 4 mm a texel, which is finer than the tablet can show there.
 *   Chosen, like every figure here, not measured on a device.
 * - `bicycle` 1024 — #5037: the road bike's maps, two sets of them, over all
 *   of its paint and over all of the rest. A bicycle is two metres long and
 *   both halves are on one map, so a texel is 2 to 3 mm; the pipeline bakes at
 *   2048 and halves. 256 until then, for #624's four drawn tiles.
 * - `rider` 1024 — #623: the rider's kit, relief and occlusion maps, over the
 *   whole body's texture coordinates. The torso is about 600 texels round,
 *   under 2 mm a texel, which is finer than the chase camera shows; 1024 is
 *   what #618's compression makes affordable inside the 6 MiB #623 allows,
 *   where RGBA8 would have been 16 MiB for the three.
 * - `town` 1024 — #1548: a mapped town's render, concrete and flat roof
 *   (`realistic-assets.ts` §`TOWN_STRUCTURE_SURFACES`), colour and normal,
 *   at the 1K ambientCG publishes them. The owner ruled on #1548 to keep them
 *   at 1K and raise {@link REALISTIC_BUILD_BYTES} rather than take them to
 *   `structure`'s 512. A town's wall fills more of the screen than a
 *   farmstead's, for longer, and is seen from the road at a few metres.
 * - `people` 2048 — #5034: the heads, the bodies and the relief of the twelve
 *   people beside the road (`realistic-assets.ts` §`REALISTIC_PEOPLE`), a face
 *   and a body 512 px each and their relief at 256, so that a face holds up at
 *   3 m. The library's own are 2048 px a face and a body: sixteen times the
 *   memory, for texels no ride brings near enough to see.
 * - `cyclist` 1024 — the scenery cyclist's one atlas (§`REALISTIC_CYCLIST`),
 *   the first row of what every person wore until #5034.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export const REALISTIC_TEXTURE_PIXELS = {
  sky: 2048,
  surface: 1024,
  model: 512,
  impostor: 2048,
  structure: 512,
  bicycle: 1024,
  rider: 1024,
  town: 1024,
  people: 2048,
  cyclist: 1024,
} as const;

/**
 * The most triangles one committed model of each class may have.
 *
 * The trees' figures are what `tools/realistic/sources.ts` asks the pipeline
 * for; the pipeline stops at or under them, and the test reads what it
 * actually shipped. #457 drew 20 000 and its write-up says the thinned canopy
 * is visible up close at that budget, which is why these are a little higher
 * and the near band is capped by count instead (below).
 *
 * ## The generated trees, measured — #1283
 *
 * Since #1283 a ride's broadleaf trees are GENERATED to their size (ADR 0049
 * D-1) rather than scans cut down to these ceilings: 6 692 and 5 800
 * triangles at full detail against 28 000, and 2 208 and 2 004 at the middle
 * level against 6 000. **No ceiling here moved**: what is spent fell, and the
 * scans — committed and loadable on the owner's page until #1293 deleted
 * them, see "The scanned broadleaves, removed" below — were held to the same
 * figures. Same route position, same camera, pinned Chromium on 2026-10-12,
 * the scans first:
 *
 * | | Scanned broadleaves | Generated broadleaves |
 * |---|--:|--:|
 * | The gate's wooded view (`game-harness.ts` §`treeLevelRun`, 900 m of the valley route), triangles a frame | 181 232 | **169 482** |
 * | The same view, draw calls | 27 | **29** |
 * | The owner's page held at `at=2550`, triangles a frame | 199 676 | **195 692** |
 * | The same page, draw calls | 31, and 32 in one run of seven | **33** in seven runs of seven |
 * | The same page, bytes of texture the load holds | 31 393 488 | **26 173 344** |
 * | Texture memory estimated on the tablet's formats, the whole set | 70.56 MiB | **65.58 MiB** |
 * | The worst vegetation the caps allow, triangles | 168 692 | **160 684** |
 * | A broadleaf wood's tree slots, every one filled | 91 940 | **26 632** |
 *
 * ⚠️ **The draw calls ROSE by two, and that is why there are two seeds a
 * species and not three.** A tree is a call a level a shape, and there are
 * four generated shapes where there were two scans. Both views are inside
 * {@link REALISTIC_WOODED_DRAW_CALLS} — which was not raised — with 6 and 2
 * to spare. As first written #1283 made SIX shapes, three seeds a species:
 * the gate's view then made 32 calls and the owner's page 35 in every run on
 * a Mac and 34 on the CI runner (38256459141) — the ceiling itself, on a
 * frame whose count is known to move by one between runs — so a seed of each
 * species was taken out again (#1289's review;
 * `tools/realistic/generated-trees.ts` §`GENERATED_TREES` says which, and
 * how they were chosen). The triangles did not move with the seeds: every
 * tree of a species is the same count. What the calls cost the tablet is
 * validation 0002's #1283 row, which is the owner's.
 *
 * ⚠️ **The ceiling is held at the two views the gate names, not by
 * construction, and it was not before #1283 either.** Elsewhere on the
 * owner's route a frame is over it with both sets: held at `at=700` the page
 * made 37 to 39 calls with the scans and 40 to 42 with the generated trees,
 * four runs each on 2026-10-12, and the count moved between runs of the one
 * held frame while its triangles did not. Why it moves was not looked for.
 *
 * ⚠️ **The build GREW, because both sets ship**: the realistic set is
 * 39 252 137 bytes where it was 36 440 765 — 2 811 372 for four trees at three
 * levels — and with the transcoder 39 836 999 of {@link REALISTIC_BUILD_BYTES}'
 * 41 943 040, 2 106 041 under it. The scanned broadleaves are
 * 10 616 301 of those bytes and go when the owner has judged the generated
 * ones on the tablet (ADR 0049 D-1, #1293), at which point the set is smaller
 * than it was before #1283. ⚠️ They went on 2026-11-26, on the owner's ruling
 * and without those rows: "The scanned broadleaves, removed" below.
 *
 * ## Every tree made again, measured — #4640
 *
 * ⚠️ **The triangle figures in the two sections around this one are the
 * trees' as they were until #4640**, which made the three kinds again with
 * smaller leaves on more cards and a crown lit as one body, and added four
 * kinds (`tools/realistic/generated-trees.ts`). **No ceiling here moved.**
 * Read off the committed files on 2026-12-22, full detail and middle level:
 *
 * | Kind | Before | Since #4640 |
 * |---|--:|--:|
 * | Oak | 6 692 / 2 208 | **6 284 / 2 176** |
 * | Hornbeam | 5 800 / 2 004 | **5 914 / 2 070** |
 * | Fir | 4 792 / 878 | **4 792 / 844** |
 * | Maple | | **5 632 / 1 942** |
 * | Birch | | **6 176 / 2 190** |
 * | Plane, a street's tree | | **5 734 / 2 070** |
 * | Pine | | **3 072 / 1 164** |
 *
 * ⚠️ **What a leaf card costs is its area, not its triangles**: every
 * fragment of a card is shaded, and the leaf texture then cuts most of them
 * away. Card area a tree at its authored size, and the share of the texture
 * that is leaf, read off the same files:
 *
 * | | Full detail, m² | Middle level, m² | Share that is leaf |
 * |---|--:|--:|--:|
 * | Oak, before | 103.0 | 93.9 | 0.40 |
 * | Oak | **119.3** | **117.8** | **0.44** |
 * | Hornbeam, before | 76.2 | 77.2 | 0.31 |
 * | Hornbeam | **90.8** | **87.0** | **0.34** |
 * | Fir, before | 195.5 | 128.6 | 0.23 |
 * | Fir | **188.4** | **122.5** | **0.25** |
 * | Maple | 123.0 | 120.8 | 0.51 |
 * | Birch | 89.4 | 86.2 | 0.42 |
 * | Plane | 92.6 | 87.9 | 0.34 |
 * | Pine | 178.5 | 150.0 | 0.43 |
 *
 * So a broadleaf shades 13 % to 25 % more fragments at the same place on
 * the screen than it did, and a fir about 5 % fewer: the fuller crown is paid for
 * in fill, on the one or two trees at full detail and the four to six at
 * the middle level (`tree-levels.ts`). ⚠️ **What that costs the tablet's GPU
 * is not measured by anything in this repository**; the lever, if its
 * reading says so, is a middle level's `leafGrowth`. Since #5002 that growth
 * is 1.5 for a broadleaf (1.7 in the table above) and 1.4 for a pine (1.6),
 * which is a fifth off a middle level's card area and brings its outline to
 * its full mesh's; no level's triangles moved.
 *
 * The owner's page, same positions and camera, pinned Chromium on a Mac,
 * `main` with #4669 first:
 *
 * | View | Draw calls | Triangles a frame |
 * |---|--:|--:|
 * | `at=2550`, no map | 35 → **32** | 154 240 → **153 966** |
 * | `town=scenery&at=2300`, open country | 33 → **34** | 115 100 → **111 612** |
 * | `town=scenery&at=948`, open country, near | 45 → **47** | 103 336 → **104 212** |
 * | `town=scenery&at=1408`, a wood's edge | 48 → **49** | 105 993 → **107 307** |
 * | `town=scenery&at=1705`, a park | 40 → **41** | 98 663 → **94 549** |
 * | `town=pasture&at=1070`, pasture | 30 → **32** | 108 986 → **112 346** |
 * | `town=settings&at=1300`, a suburb | 34 → **36** | 87 273 → **90 369** |
 * | The frozen village frame | 46 → **45** | 162 834 → **165 006** |
 *
 * A mapped view draws one or two calls more because it plants more species,
 * and a species is one distant picture, one instanced call
 * (one a TREE read 36, 55, 56, 48, 38 and 36, and the village frame 48).
 * ⚠️ **#5002 gave every tree its own and drew a KIND of tree in one call**,
 * the pictures being layers of one texture (`three-renderer.ts`
 * §`withImpostors`). The load holds 36 497 600
 * bytes of texture where it held 32 771 512, and the committed tree files
 * are 13 669 654 bytes in 56 files where they were 4 119 354 in 24: the
 * realistic set is 54 193 141 bytes of {@link REALISTIC_BUILD_BYTES}, in 161
 * files, once #4668's two are beside them.
 *
 * ## The generated firs, measured — #1294
 *
 * Since #1294 a ride's conifers are generated too: two firs, the pinned
 * generator's evergreen, each bough carrying cards of Poly Haven's
 * photographed fir sprigs — **4 792** triangles at full detail against the
 * scanned fir's 23 996, and **878** at the middle level against 5 998. **No
 * ceiling here moved.** Same route positions, same camera, pinned Chromium
 * on a Mac on 2026-10-12; the middle column is the world #1283 left:
 *
 * | | Every tree a scan | Generated broadleaves, scanned firs | Every tree generated |
 * |---|--:|--:|--:|
 * | The gate's wooded view, triangles a frame | 181 232 | 169 482 | **115 718** |
 * | The same view, draw calls | 27 | 29 | **29** |
 * | The owner's page held at `at=2550`, triangles a frame | 199 676 | 195 692 | **131 684** |
 * | The same frame, draw calls | 29 | 31 | **31** |
 * | The owner's page held at `at=700`, triangles a frame | 207 587 | 161 227 | **135 627** |
 * | The same frame, draw calls | 35 | 38 | **38** |
 * | The page, bytes of texture the load holds | 31 393 488 | 26 173 344 | **19 838 224** |
 * | Texture memory estimated on the tablet's formats, the whole set | 70.56 MiB | 65.58 MiB | **59.54 MiB** |
 * | The worst vegetation the caps allow, triangles | 168 692 | 160 684 | **103 336** |
 * | A conifer wood's tree slots, every one filled | 83 980 | 83 980 | **14 852** |
 *
 * ⚠️ **The draw calls in this table are one frame's, and the 33 and the 31
 * of the table above are the same frame.** The owner's page reports a mean
 * over its window, and until #1294 that window also held the warm-up and the
 * page's very first render, which makes about twice the calls of every later
 * frame — 60 and then 31 at `at=2550`, read frame by frame — so the page said
 * 33 where the frame made 31, and 32 to 35 as a busier machine fit fewer
 * frames into its four seconds
 * (`browser/realistic-harness.ts` §`RealisticSample.drawCalls`). The page now
 * counts from the end of the warm-up and reports each of this table's figures
 * as its own: 29, 31 and 31 at `at=2550`, 35, 38 and 38 at `at=700`. That is why
 * #1283's count "moved between runs of the one held frame while its triangles
 * did not". The frame's own count did not move in any run, and it is the same
 * with the generated firs as with the scanned ones at each of the seven
 * positions looked at: two shapes stand where two stood. Held at `at=700` the
 * frame is over {@link REALISTIC_WOODED_DRAW_CALLS} with every set, by three
 * with both of the last two, as it was before #1294.
 *
 * ⚠️ **What this does not measure is the cut-out.** A fir is drawn as 1 100
 * sprig cards of about 0.42 m, under a quarter of each covered by needles:
 * 196 m² of card to a tree, where a generated oak's leaf cards are 104 m²,
 * and every fragment of a card is run as far as the cut before it is
 * discarded. The middle level keeps one card in three, enlarged, for 129 m²
 * against the oak's 99. The triangles fell by a third on the owner's page;
 * whether the frame got cheaper on a tablet's GPU is not something a
 * triangle count says. In the software rasteriser the held frame at
 * `at=2550` was drawn 54 to 62 times in four seconds with the scanned firs
 * and 54 to 57 with the generated ones, on a machine busy with other work:
 * runs of one set differed by as much as the two sets did, so nothing was
 * learnt there either. Validation 0002's #1294 rows are the measurement, and
 * they are the owner's.
 *
 * ⚠️ **The build grew again, because every set ships**: the generated firs
 * are 1 307 982 bytes, and the realistic set with the transcoder is
 * 41 144 981 of {@link REALISTIC_BUILD_BYTES}' 41 943 040 — **798 059 under
 * it**, where it was 2 106 041 under. The scanned firs are 8 681 763 of those
 * bytes and the scanned broadleaves 10 616 301; which go is the owner's to
 * say after the tablet rows (ADR 0049 D-1, #1293).
 *
 * ## The scanned broadleaves, removed — #1293
 *
 * The owner ruled on 2026-11-26 that the scanned broadleaves go: no default
 * ride had drawn them since #1283, and they were the largest thing in a build
 * 231 387 bytes under the 47 MiB it then had while three lanes were adding models
 * (#3249). ⚠️ **Without the tablet rows ADR 0049 D-1 asks for** — validation
 * 0002's AH-1283 rows were never filled in — which is that ADR's amendment of
 * 2026-11-26 on the scans, and the owner's to have ruled.
 *
 * What went: `island_tree_02` and `tree_small_02`, eight files at three
 * levels each, **10 616 301 bytes**; their `ASSETS.toml` rows, their recipe
 * (`tools/realistic/sources.ts` §`OUTPUTS`) and their pinned inputs; the
 * `scanned` set (`realistic-assets.ts` §`RealisticTrees`); the owner's page's
 * `generated-trees` lever; and the gate's load of them (`game-harness.ts`
 * §`treeLevelRun`). Read off the committed files by `realistic-budget.test.ts`
 * on 2026-11-26:
 *
 * | | Before | After |
 * |---|--:|--:|
 * | The realistic set, bytes | 48 466 823 | **37 850 522** |
 * | With the transcoder | 49 051 685 | **38 435 384** |
 * | Under {@link REALISTIC_BUILD_BYTES}' 104 857 600 | 55 805 915 | **66 422 216** |
 *
 * The ceiling is the 100 MiB the owner ruled on #3337 the same day, which
 * merged first; against the 47 MiB (49 283 072) it replaced, the "before"
 * was 231 387 under. **No figure in this file was moved by this change, the
 * build ceiling included**: the bytes were freed for the models #3249's
 * lanes add, and lowering the ceiling to the new figure would take them back. Every column headed "Scanned
 * broadleaves" or "Every tree a scan" in the two tables above is a
 * measurement of a set that can no longer be loaded: a record of 2026-10-12,
 * not something a gate still holds. What a ride draws did not change — it
 * was already the generated trees, and the scanned FIRS still ship behind
 * `?levers=-generated-conifers`.
 *
 * Held by `realistic-budget.test.ts`, which reads every committed realistic
 * file back off disk against it. Since #1549 the renderer reads its
 * `structure` figure too, to share the structure term between the procedural
 * structures and the mapped buildings (`three-renderer.ts`
 * §`RealisticDrawing.updateMapped`), and since #1550 `footprint-buildings.ts`
 * §`FOOTPRINT_MAX_TRIANGLES` reads it, which a ride with a corridor plans to.
 */
export const REALISTIC_TRIANGLES: Readonly<
  Record<
    | RealisticVegetationKind
    | 'tree-middle'
    | 'rider'
    | 'structure'
    | 'roadside'
    | 'chain-link'
    | 'animal'
    | 'animal-far'
    | 'bale',
    number
  >
> = {
  'tree-broadleaf': 28_000,
  'tree-conifer': 24_000,
  /**
   * A tree's middle level of detail, either kind — #617: **6 000**, the top of
   * the 4 000–6 000 the issue suggested. It is the most the frame's saving
   * leaves room for: {@link REALISTIC_TREE_LEVELS} draws up to six trees at
   * this level, and at 6 000 the worst frame still falls by 63 988, over the
   * 60 000 #617 asks; at 6 700 it would not. The most, rather than less,
   * because a middle tree is already a fifth of a near one's triangles, and
   * every triangle here is canopy a rider sees at 20 to 60 m.
   */
  'tree-middle': 6_000,
  shrub: 6_500,
  rock: 2_500,
  rider: 9_000,
  /**
   * One realistic structure, every surface together, in its heaviest shape —
   * #475, and since #500 a building with its doors, windows, eaves and
   * chimneys: **640**. Built in `three-renderer.ts` from `buildings.ts`'
   * numbers rather than read off a file, so it is held there
   * (`realisticStructureTriangles`). The heaviest today is a church at 580:
   * six arched nave windows, an arched door and window in the tower, each
   * framed, recessed and glazed.
   *
   * ⚠️ **It was 96 until #500**, when the heaviest built shape was a fence's
   * five posts and two rails and a house was 18 triangles. A reviewer who
   * remembers a house cheaper than a fence is reading the old file.
   *
   * ⚠️ **The frame's triangles COUNT the structures since
   * [#506](https://github.com/openzigs/onyourleft/issues/506)**, and a reviewer
   * who remembers this note saying why they need not is reading the old file.
   * It argued that a realistic structure is no heavier than the stylised one
   * at the same place — which is still true, and `realistic-budget.test.ts`
   * still holds it kind by kind and shape by shape, under the lightest Kenney
   * house (770) — and concluded that the frame need not count them. The
   * conclusion did not follow: the stylised world has no triangle budget to be
   * no heavier than, and 240 buildings at this figure are 153 600 triangles a
   * frame that {@link REALISTIC_FRAME_TRIANGLES} never saw. It was over before
   * #500 as well, by less: 240 fences at 84 triangles are 20 160, against
   * 4 314 of room. {@link REALISTIC_STRUCTURE_ITEMS} is what bounds them now.
   */
  structure: 640,
  /**
   * One roadside model — #1274: **240**, what `tools/realistic/sources.ts`
   * §`ROADSIDE_MODEL_SOURCES` asks the pipeline to cut Poly Haven's street
   * lamp to (it stops at 223); the barrier is asked for 48 and is 48. A lamp
   * post is seen at 5 to 120 m (`streets.ts` §`FURNITURE_DRAW_METRES`), as a
   * column a few pixels wide and a lantern; 240 keeps the lantern's four
   * panes, its cap and the post's mouldings, and the stylised post is 88.
   * Neither carries a picture: each is coloured a vertex at a time and drawn
   * inside the call its stylised shape makes, so what this class costs is
   * these triangles and nothing else — {@link REALISTIC_STREET_TRIANGLES}
   * counts the lamps and {@link REALISTIC_GANTRY_TRIANGLES} the barriers.
   *
   * Since the owner's ruling of 2026-11-05 a village's litter is in this
   * class too: Poly Haven's `trashbag` at 60 and `old_tyre` at 64, which
   * {@link REALISTIC_STREET_TRIANGLES} counts at `litter.ts`
   * §`LITTER_CAPACITY`.
   */
  roadside: 240,
  /**
   * One piece of chain-link fence — #1274, the owner's ruling of 2026-11-05:
   * **180**. `tools/realistic/sources.ts` §`CHAIN_LINK_SOURCE` cuts Poly
   * Haven's kit to five posts and four panels' tubes, which the committed
   * file holds as 143 triangles, and its wire to its four planes faced both
   * ways, 16: 159. It carries no picture but the wire's opacity, and it is
   * drawn folded into the field fence's own instanced mesh
   * (`three-renderer.ts` §`RealisticStructureBelts`), so EVERY realistic
   * fence instance submits the field fence's 84 and these: 243, under the
   * 580 of the heaviest structure that {@link REALISTIC_STRUCTURE_ITEMS}'
   * term prices every structure slot at — the frame's sum does not move.
   *
   * ⚠️ **#3252's timber fence and noise barrier are NOT in this mesh.**
   * Folded here as first written, every fence instance submitted 216
   * triangles more and the Delivery village's frame went 1 708 over
   * {@link DELIVERY_VILLAGE_FRAME_TRIANGLES}. They share ONE mesh of their
   * own, the fence's second variant (96 and 120 triangles, folded as these
   * are), drawn only where one stands: `three-renderer.ts`
   * §`builtFenceGeometry`, {@link REALISTIC_STRUCTURE_MESHES}.
   */
  'chain-link': 180,
  /**
   * One grazing animal at its near level — #3286, ADR 0099 D-4 item 1: 600
   * until #4387, the pack's cow cut to 556. **1 200** since #4387: the owner
   * judged the pack's animals unrealistic on 2026-12-14, and the cow and the
   * sheep the pipeline now models (`field-life-shapes.ts`
   * §`FIELD_LIFE_SHAPE_TRIANGLES`) are 1 082 and 726 — a body, neck and head
   * smooth enough to read round, four legs with a knee, a hock and a hoof, and
   * ears, a tail and an udder. Raised to the first round figure over the cow,
   * and no further: six of them are 6 492 triangles on a frame, about 2 % of
   * {@link REALISTIC_FRAME_TRIANGLES}. Held by `field-life-belt.test.ts`,
   * which reads every committed shape off `field_life.glb` and counts.
   */
  animal: 1200,
  /**
   * The same animal at its far level — #3286: 60 until #4387, the pack's
   * animal cut to 54, which drew a far sheep as a lump with barely a leg.
   * **150** since #4387: the modelled animals' far level is 140, a six-sided
   * body, a neck and a head, and four three-sided legs, so a cow 60 m away
   * still stands on four legs.
   */
  'animal-far': 150,
  /** One round bale, either level — #3286: **60**; the pipeline's 14-sided bale, 52 today. */
  bale: 60,
};

/**
 * The most triangles the road bike may have at each of its levels — #5037, the
 * committed `aero_bike.glb`, whose pipeline stops over any of the three:
 *
 * - `near`, **12 000**: the rider's own, which the camera follows. The ceiling
 *   the bicycle has had since #369; the maintainer approved the shape at it on
 *   2026-12-28. Until #5037 the bicycle was 5 356 triangles.
 * - `mid`, **3 690**: every other rider's in the realistic body. This one PAYS
 *   for the near one: the fullest frame draws four of them, and had 16
 *   triangles left with five bicycles of 5 356. 4 × (5 356 − 3 690) is what the
 *   near one's 6 644 more take, so no frame's ceiling moves.
 * - `far`, **684**: a stand-in's ({@link REALISTIC_REMOTE_STYLISED_RIDERS}),
 *   cranks included, which is what its shapes had until now: 516 and 168.
 *
 * ⚠️ **Ceilings on the model, and since #506 NOT terms of the frame's sum**:
 * {@link REALISTIC_FRAME_TRIANGLES}' test counts the bicycles as built, as it
 * counts every other asset. @see REALISTIC_STRUCTURE_ITEMS
 *
 * @test-facing held by `realistic-budget.test.ts` §"#5037", and read by the
 * pipeline (`tools/realistic/sources.ts`), which stops over any of them
 */
export const AERO_BIKE_TRIANGLES = { near: 12_000, mid: 3_690, far: 684 } as const;

/**
 * The most triangles a tree or a bush GROWN in code may have, at each level —
 * #3252, ADR 0099 D-4 item 1: a class of its own, with a test, in the pull
 * request that adds it (`grown-trees.ts`, held by `grown-trees.test.ts`,
 * which grows every species and counts).
 *
 * ⚠️ **Each figure is the heaviest COMMITTED generated tree of its kind,
 * rounded up to the hundred, and not the class's ceiling** — a generated oak
 * was 6 692 at full detail and 2 208 at its middle level, a generated fir
 * 4 792 and 878, when these were set ({@link REALISTIC_TRIANGLES},
 * "measured"; since #4640 no committed tree is heavier, and no setting
 * plants a grown TREE — `scenery-plan.ts` §`isPlantedShape`). So a grown tree
 * standing in any of `tree-levels.ts`' slots is no heavier than the tree
 * that could already stand there, the worst frame's vegetation is what it
 * was, and {@link REALISTIC_FRAME_TRIANGLES} and
 * {@link REALISTIC_REMOTE_TRIANGLES} are not asked for anything
 * (ADR 0099 D-4 item 4). A bush is a quarter of {@link REALISTIC_TRIANGLES}'
 * `shrub`, which the scanned shrubs fill.
 *
 * What a grown species costs beyond its triangles: no model file, and no far
 * draw call, because its far band is its host's impostor in the host's own
 * mesh. Since #3322 the six wear maps of their own, which are
 * {@link REALISTIC_GROWN_MAPS}' to count; until then they wore a committed
 * tree's. It costs the time to grow it when the world loads,
 * about 40 ms for all six on a laptop, which nothing here bounds, and its
 * geometry's bytes on the GPU.
 *
 * @test-facing held by `grown-trees.test.ts`, which grows every species and
 * counts each level against it, and `scenery-shapes.test.ts`; the generator
 * is handed each species' own numbers and never asks what the ceiling is
 */
export const REALISTIC_GROWN_TRIANGLES = {
  'tree-broadleaf': { full: 6_700, middle: 2_300 },
  'tree-conifer': { full: 4_800, middle: 900 },
  shrub: { full: 1_650 },
} as const;

/**
 * What the grown species' own maps may add — #3322's own ceiling, inside
 * {@link REALISTIC_TEXTURE_MEMORY_BYTES} and {@link REALISTIC_BUILD_BYTES}:
 * **1.5 MiB** of texture memory as the tablet is handed it, and **768 KiB**
 * of build, for all six species together.
 *
 * Ten files (`realistic-assets.ts` §`REALISTIC_GROWN_LEAVES`,
 * §`REALISTIC_GROWN_BARK`): one leaf atlas of six sprigs, 1024 × 512 ETC1S
 * with its alpha (a byte a texel, 0.67 MiB with its mipmaps) and its normal
 * map, 512 × 256 UASTC (0.17 MiB); and for each of the four grown trees a
 * 256 px bark, ETC1S (0.04 MiB) and its normal map, UASTC (0.08 MiB).
 * 1.33 MiB estimated and 541 019 bytes of files when they were added.
 *
 * They add no draw call: a grown shape is still two materials, its wood's
 * and its leaves', merged into one a level (`three-renderer.ts`
 * §`grownShapeOf`, §`mergeShapeMaterials`). The sizes are the ones a
 * committed generated tree's own leaf card and bark have, so the lowest
 * quality rung samples nothing larger than it did.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads the ten
 * committed files back off disk against it and counts them in the frame's
 * sum against {@link REALISTIC_TEXTURE_MEMORY_BYTES}; the renderer spends it
 * only on the realistic path
 */
export const REALISTIC_GROWN_MAPS = {
  textureBytes: 1.5 * MEBIBYTE,
  buildBytes: 768 * 1024,
} as const;

/**
 * How many SHRUBS and ROCKS are drawn as meshes in one frame — the nearest
 * ones; every one beyond is not drawn at all.
 *
 * ⚠️ **This is what bounds the frame's triangles, not the scenery density.**
 * `scatter.ts` places up to `SCATTER_MAX_ITEMS`, so a cap by distance alone
 * would put dozens of shrubs in the near band on an overgrown verge. A cap by
 * count holds whatever the road.
 *
 * ⚠️ **The trees are not here since #617**, and a reviewer who remembers
 * "the nearest 3 broadleaf and 3 conifer" is reading the old file: they have
 * three levels now, counted by {@link REALISTIC_TREE_LEVELS}.
 */
export const REALISTIC_NEAR_MESHES: Readonly<
  Record<Exclude<RealisticVegetationKind, 'tree-broadleaf' | 'tree-conifer'>, number>
> = {
  shrub: 8,
  rock: 12,
};

/**
 * How many realistic trees are drawn at each level of detail — #617, #5002:
 * **two** full meshes and **six** middle ones, whatever the road. Every tree
 * beyond is its impostor. They are SLOTS: a tree on its way from one level to
 * the next is drawn at both and holds one of each until it is through
 * (`tree-levels.ts` says who gets one), so a hand-over adds nothing to them.
 *
 * ⚠️ **Until #5002 this read one full and four middle**, and a tree's level
 * was its RANK: a fifth of the way from its rank's edge to the next and it was
 * drawn at two levels, so two full meshes and six middle ones were the most a
 * frame drew, as now. But a tree beyond a bend, or a rider passing between
 * two, swapped ranks and back, and each swap was a tree changing its shape.
 *
 * ## The worst frame, before and after
 *
 * | Trees | Triangles |
 * |---|--:|
 * | Before: 3 broadleaf at 28 000 and 3 conifer at 23 996, hard swap | 155 988 |
 * | Now: 2 full at 28 000 (either kind's heaviest) | 56 000 |
 * | Now: 6 middle at 5 998 (the heaviest committed middle file) | 35 988 |
 * | Now, together | 91 988 |
 *
 * — **64 000 fewer** (63 988 with every middle file at its 6 000 ceiling),
 * which is #617's "at least 60 000", and
 * `realistic-budget.test.ts` sums it off the committed files rather than
 * trusting this table.
 *
 * ## ⚠️ Both kinds ranked together, and why not a count per kind
 *
 * #617 asked for "a near count and a middle count per tree kind", which would
 * double every slot: four full trees are 103 992 triangles before a single
 * middle one, where the whole tree budget after its 60 000 cut is 95 988. So
 * the nearest tree of EITHER kind is full, where before #617 the nearest three
 * of EACH were.
 *
 * ## ⚠️ The triangles freed are NOT spent, and that is a decision
 *
 * #617 asks whether any go back to {@link REALISTIC_STRUCTURE_ITEMS}, restoring
 * field boundaries #506 took. They do not in this change: the tablet row
 * (validation 0002's Part for #616, a 20-minute pair) has not been taken, and
 * #506 was the lesson that a frame figure raised on arithmetic alone is a
 * figure nobody measured. The frame's worst case now sits 65 350 under
 * {@link REALISTIC_FRAME_TRIANGLES}; spending them is the change after the row.
 */
export const REALISTIC_TREE_LEVELS: TreeLevels = {
  near: 2,
  middle: 6,
  dithered: true,
  // A second and a third a level (#5002; ten frames until then), in which a
  // rider at 9 m/s closes 12 m on a tree 20 to 35 m off: the same at 60 frames
  // a second as at 30, and where the rate wanders. A fortieth of a crown's
  // pixels at most change in a frame, where a tenth did.
  handOverSeconds: 4 / 3,
  handOverFrames: 40,
  rankOnly: 'visible',
};

/**
 * The most draw calls the wooded view may make: **35** — #639, the 33 it made
 * before #617 and the +2 #617 allowed its middle level.
 *
 * ## Where the calls went, and where they came back
 *
 * An instanced mesh is a call per level per variant per MATERIAL, and every
 * committed tree carries three. #617's middle level, drawn beside the full
 * meshes and the impostors, took #617's wooded view from 33 to 39 (PR #637,
 * against `86cfa5c`); on `main` at `553ce05` the same view made 37, and the
 * owner's page at `at=2550` (#616's counter) 39. Since #639 each tree level
 * is ONE material with its scan's materials as layers
 * (`three-renderer.ts` §`mergeShapeMaterials`), so a level of a variant is one
 * call whatever the scan was made of, and the frame's triangles and texture
 * memory are what they were.
 *
 * | Wooded view, pinned Chromium, 2026-09-28 | Before #639 (`553ce05`) | After |
 * |---|--:|--:|
 * | `game-harness.ts` §`treeLevelProbe`, 900 m of the valley route | 37 | **27** |
 * | The owner's page, `realistic.html?at=2550` (#616's counter) | 39 | **31** |
 * | The gate's wooded view, triangles submitted | 181 606 | 181 606 |
 * | The gate's wooded view, pixels that differ (640 × 360) | — | 0 |
 *
 * So the wooded view is 6 under #617's 33 + 2, and 2 under the 33 it made
 * before #617 at all.
 *
 * ⚠️ **Since #1283 some of that room is spent**, and a reviewer who remembers
 * 27 and 31 is reading the scans' figures: with the four generated
 * broadleaves the gate's wooded view makes **29** calls and the owner's page
 * at `at=2550` **33** — 6 and 2 under this ceiling — because a tree is a call
 * a level a SHAPE and there are four shapes where there were two.
 * {@link REALISTIC_TRIANGLES} has the table, and says why it is four shapes
 * and not the six #1283 first made, which put the page AT 35. The scans,
 * loaded on the same views, made 27 and 31 (32 in one run of seven: the
 * page's count moves by one between runs of the same held frame) until #1293
 * deleted them.
 *
 * ⚠️ **#1294 found what moves, and the page's 33 and 31 were a mean, not a
 * frame's count**: the page counted its very first render, which makes about
 * twice the calls of every later frame, so the held frame at `at=2550` makes
 * 31 with the generated broadleaves and 29 with the scans, and the page
 * added one to three to each by how few frames it drew before its sample.
 * It now counts from the end of its warm-up and says 31 and 29 itself. The
 * generated firs add no call to either view. {@link REALISTIC_TRIANGLES},
 * "The generated firs, measured".
 *
 * ⚠️ **#1523 spends three more, on purpose**: each fir mesh a frame draws at
 * its full or middle level is drawn after a depth pre-pass of its own
 * (`three-renderer.ts` §`withDepthPrepass`), a depth-only call that lets the
 * lit pass skip about four fragments in five of a fir's cut cards. The gate's
 * wooded view makes **32** calls with it and 29 without; at most four are
 * added (two shapes, two levels). This ceiling was not raised.
 *
 * ⚠️ **#2389 spends the last one where a station of course dressing is in
 * view**: its arch, banners and flags are the decoration belt's one call
 * ({@link COURSE_DRESSING_TRIANGLES}), which a wooded frame with no holiday
 * did not draw before. The owner's page at `at=2550` has one in view and makes
 * **35** calls, AT this ceiling (34 with `levers=-dressing`, measured
 * 2026-12-17 in the pinned Chromium). This ceiling was not raised.
 *
 * ⚠️ **#4682: a frame that draws a piece of the shade's bake submits up to
 * three calls more than its world's**, on six frames in each 24 m ridden
 * (`three-renderer.ts` §`ShadeWindow`). They are drawn into the shade's own
 * small targets before the world, not in it. This ceiling is the world's
 * frame, held on a view that is not moving, which bakes nothing; it was not
 * raised. `game.browser.spec.ts` §"#4682" counts a bake's frames.
 *
 * ⚠️ **A browser-gate figure, not a device measurement.** The call count does
 * not depend on the GPU, so SwiftShader counts what the tablet would; what the
 * calls COST there is validation 0002 Part AH's row, which is the owner's.
 *
 * @test-facing held by `game.browser.spec.ts` §"#639", which counts the wooded
 * view's calls at the WebGL entry points against it, with the same view drawn
 * with each tree's layers apart as the control that must exceed it; and by
 * `realistic.browser.spec.ts`, which holds the owner's page at `at=2550` to it
 */
export const REALISTIC_WOODED_DRAW_CALLS = 35;

/**
 * The most draw calls the owner's page may make on its village frame —
 * `route=village` held at `synthetic-road.ts` §`VILLAGE_HOLD_METRES`, the top
 * rung, on Halloween with #1624's probe on every anchor in reach: **50**.
 *
 * ⚠️ **A freeze, not a budget** — owner ruling on #1689, 2026-10-25. That
 * frame made 58 calls on `main` with no decoration, against the page's
 * {@link REALISTIC_WOODED_DRAW_CALLS} of 35, and no gate saw it: every village
 * feature since #1534 had added calls there. The ruling froze it at its count
 * plus one for the decoration belt (59), and has each merge lower it in the
 * same pull request: #1689's own merged the street furniture's lamp posts,
 * bollards and bins, three materials made from the same numbers, into one
 * mesh, and the bench into another (`three-renderer.ts` §`FurnitureBelt`),
 * 58 to 56 calls with the same triangles, so 57. From here a feature that
 * adds a village call removes one, or asks the owner.
 *
 * ⚠️ **57 → 50 with #1566**, which added a call and took eight: the houses in
 * view are #1585's house models, all in ONE call (`three-renderer.ts`
 * §`VillageHouseBelt`), where the procedural houses had been a mesh a shape
 * and surface — two shapes in four surfaces; and a village's rows of shops
 * share one shape (`settlements.ts` §`everyVillagePlot`), so its four
 * commercial plots cost the one row of shops' four. Measured 2026-10-26 in
 * the pinned Chromium: 50 on the hold, and 57 with `levers=-village-models`
 * (`realistic-town.browser.spec.ts` §"#1566"), which is `main`'s figure
 * before #1566. The ruling has the number follow a saving down in the same
 * pull request. The call count is not the tablet's cost: the models'
 * triangles are (about 9 700 more on the hold, inside the structure term),
 * and that is validation 0002 Part AH's row.
 *
 * ⚠️ **50 → 46 with #3319**, the owner's ruling of 2026-12-01 on PR #3578
 * that a village's pavement is planted with street trees too
 * (`street-trees.ts`). Measured 2026-12-01 in the pinned Chromium on one
 * build: 46 calls and 162 834 triangles on the hold, and 50 and 166 374 on
 * the same build with no street tree handed to the scenery. Fewer, not more:
 * the lime and the hornbeam are the trees nearest the rider, so they take the
 * vegetation belt's near and middle slots, which are given by rank over every
 * kind (`tree-levels.ts`), and the shapes that held them — each a mesh at
 * that level, a fir's with its depth pre-pass (#1523) — are drawn further
 * out or not at all. The ruling has the number follow a saving down in the
 * same pull request.
 *
 * ⚠️ **46 → 45 with #4640**, which made every tree again and planted a
 * street with its own tree, the plane, where it had the lime grown in code
 * (`scenery-plan.ts`). Measured 2026-12-22 in the pinned Chromium: 45 calls
 * and 165 006 triangles on the hold, 46 and 162 834 before. The trees
 * nearest the rider are other shapes, so other meshes hold the vegetation
 * belt's near and middle slots; which call went was not broken down.
 * The ruling has the number follow a saving down in the same pull request.
 *
 * ⚠️ **45 → 43 with #5002**, which draws a KIND of tree's distant pictures in
 * one call where each species was one (`three-renderer.ts` §`withImpostors`),
 * and has a tree keep the mesh it has (`tree-levels.ts`). Measured 2026-12-27
 * in the pinned Chromium: 43 calls and 161 164 triangles on the hold. The
 * ruling has the number follow a saving down in the same pull request.
 *
 * ⚠️ **43 → 42 with #5034**, which draws everybody beside the road in one
 * call where the bodies and the flat pictures beyond them were two
 * (`three-renderer.ts` §`PeopleBelt`). Measured 2026-12-28 in the pinned
 * Chromium: 42 calls and 155 622 triangles on the hold. The ruling has the
 * number follow a saving down in the same pull request.
 *
 * ⚠️ **Not the village's real ceiling.** The tablet pair (#733 / #1537)
 * decides that when the device checks resume; the call count does not depend
 * on the GPU, so the pinned Chromium counts what the tablet would.
 *
 * @test-facing held by `realistic-town.browser.spec.ts` §"#1689", which counts the
 * frame at the WebGL entry points
 */
export const REALISTIC_VILLAGE_DRAW_CALLS = 42;

/**
 * The most draw calls the owner's page may make on its village frame **while
 * a Delivery round runs** — the same hold as {@link REALISTIC_VILLAGE_DRAW_CALLS}'
 * (`route=village` at `VILLAGE_HOLD_METRES`, the top rung, on Halloween),
 * carrying #1814's worst case: **53**, approved by the owner on 2026-10-29
 * on #1815's pull request (#1851), on the desktop measurements; the tablet's
 * reading is still owed under #1815.
 *
 * ⚠️ **It applies only while Delivery runs** — owner ruling DL6b of
 * 2026-10-27 on the epic #1803, recorded as ADR 0059 D-3. A frame carrying no
 * round (`port.ts` §`SceneFrame.delivery` absent, every ordinary ride) is held
 * to the frozen 42, which this does not raise and does not replace:
 * {@link villageDrawCallCeiling} is the one place the choice is made. The
 * owner accepts the cost in dropped frames on the tablet for Delivery only,
 * while #1523 holds its GPU at its ceiling; that is why this is a second
 * constant and not a raise of the first.
 *
 * ## Where 53 comes from — #1815
 *
 * The frozen frame's 50, plus the three calls `three-renderer.ts`
 * §`DeliveryBelt` adds: one instanced call each for the parcels, the house
 * markers and the obstacles, whatever their count (#1814, held by
 * `delivery.browser.spec.ts`). Nothing is rounded up past it: the belt's
 * count does not move with the pieces' number or place (it is not
 * frustum-culled), and the held frame's count did not move between runs, so
 * a margin would be room for a fourth call nobody has asked the owner for.
 * Measured on the frozen frame with 20 of each piece (`?delivery=20`,
 * `realistic-delivery.browser.spec.ts`) in the pinned Chromium on 2026-10-29:
 * 53 calls and 171 874 triangles, against 50 and 164 474 on the same frame
 * with no round, in every one of five loads of each — three in SwiftShader
 * and two on a Mac's own GPU.
 *
 * ⚠️ **53 → 49 with #3319**: the frozen frame's own 50 → 46
 * ({@link REALISTIC_VILLAGE_DRAW_CALLS}, the village's street trees), and the
 * belt's three on top, unmoved. Measured 2026-12-01 in the pinned Chromium:
 * 49 calls and 199 894 triangles with 20 of each piece.
 *
 * ⚠️ **49 → 48 with #4640**: the frozen frame's own 46 → 45, and the belt's
 * three on top, unmoved. Measured 2026-12-22 in the pinned Chromium: 48
 * calls and 202 626 triangles with 20 of each piece.
 *
 * ⚠️ **48 → 46 with #5002**: the frozen frame's own 45 → 43, and the belt's
 * three on top, unmoved. Measured 2026-12-27 in the pinned Chromium: 46
 * calls and 198 784 triangles with 20 of each piece.
 *
 * ⚠️ **46 → 45 with #5034**: the frozen frame's own 43 → 42, and the belt's
 * three on top, unmoved. Measured 2026-12-28 in the pinned Chromium: 45
 * calls and 193 242 triangles with 20 of each piece.
 *
 * ⚠️ **The call count is the desktop half.** It does not depend on the GPU,
 * so the pinned Chromium counts what the tablet would; what the three calls
 * COST there — frames over 20 ms, the GPU's frequency — is #1815's tablet
 * step for #733, which the owner reads against this number.
 *
 * @test-facing held by `realistic-delivery.browser.spec.ts`, which counts
 * the Delivery village frame at the WebGL entry points, and by
 * `realistic-budget-village.test.ts`; nothing in the product applies a
 * draw-call ceiling at run time
 */
export const DELIVERY_VILLAGE_DRAW_CALLS = 45;

/**
 * The most triangles a Delivery village frame may submit — #2362, round 6 of
 * PR #2378's review: **205 000**. Beside {@link DELIVERY_VILLAGE_DRAW_CALLS},
 * because the belt's calls stay at three while its obstacle geometry can grow
 * unseen: every obstacle instance submits the whole roster
 * (`three-renderer.ts` §`DELIVERY_OBSTACLE_TRIANGLES`, 1 522; 1 546 since #2396). Measured on the
 * frozen frame with 20 of each piece in the pinned Chromium on 2026-11-09:
 * 201 356 triangles (the level frame, `town=level`, 181 615). Round 5's three
 * whole cars made it 261 436, within 2 % of the frame #1523 measured on the
 * tablet with its GPU at the ceiling (266 739); #1815 recorded 171 874 before
 * any car. ⚠️ **The 2 % between that measurement and this ceiling is not
 * noise** (#2395): the frozen frame draws the same triangles on every run. It
 * is headroom for scenery growth, and only the nightly browser run checks it
 * (`browser/nightly.ts` lists `realistic-delivery.browser.spec.ts`), so a
 * scenery change that adds triangles to this frame re-measures it and says
 * the new count here. A change past the ceiling goes to the owner and the
 * tablet list (#733). #2576: a level frame's corridor
 * holds at most five obstacles at any density a level may ask for, a quarter of
 * that frame's twenty (`delivery/levels/level-frame-obstacles.test.ts`).
 *
 * @test-facing held by `realistic-delivery.browser.spec.ts`; nothing in the
 * product applies a triangle ceiling at run time
 */
export const DELIVERY_VILLAGE_FRAME_TRIANGLES = 205_000;

/**
 * The most instances the Delivery belt's obstacle call draws once a round's
 * moving cars are in it — #4554, ADR 0114 D-4.2: **20**, the obstacles
 * {@link DELIVERY_VILLAGE_FRAME_TRIANGLES} was measured with. Every instance
 * submits the whole roster, a moving car's as an obstacle's, so the ceiling
 * holds whatever mixture they are. The obstacles come first and the cars take
 * what is left (`three-renderer.ts` §`DeliveryBelt`). A level frame has at
 * most five obstacles and `moving-cars.ts` §`MOVING_CARS_MAX` (3) cars, eight.
 */
export const DELIVERY_OBSTACLE_INSTANCES_MAX = 20;

/**
 * The most triangles Delivery's car may be in the realistic world — #2540,
 * the owner's ruling of 2026-11-12 on it: **about 1 450 a car**, "trim to
 * fit, not raise the limit". Every obstacle instance submits the whole
 * roster, the car's triangles included (`three-renderer.ts`
 * §`DELIVERY_REALISTIC_OBSTACLE_TRIANGLES`), so this car's share of
 * {@link DELIVERY_VILLAGE_FRAME_TRIANGLES}' 3 644 of room on the frame of
 * twenty that measured 201 356 is 182 an instance over the stylised car's
 * 1 268. Kenney's sedan was 1 376; since its PR met #2512's and #2518's
 * pieces on the same frame (204 514 with the stylised car), its wheels were
 * 120 each, not 166, and it was 1 192, so the frame still fit. Since #2847
 * (ADR 0085) the three PSX cars, all three together, are 1 222
 * (`tools/realistic/sources.ts` §`DELIVERY_CAR_SOURCE`): every instance
 * submits every body, so this ceiling holds the three as it held the one.
 * ONE level of detail: a second would be more triangles in the roster every
 * instance submits, never fewer.
 *
 * @test-facing held by `delivery-car.test.ts`, which reads the committed GLB
 * back; the product builds the roster and does not read this number
 */
export const DELIVERY_CAR_TRIANGLES = 1_450;

/**
 * The most draw calls the realistic village frame may make **while a lap
 * race runs** — #1971, ADR 0060 D-10.2: **approved by the owner on
 * 2026-11-01**. The tablet read it on 2026-11-01 (village frame held, 30 s
 * soak, 5 min sampled): 58 calls, p99 16.72 ms, 0.21 % of frames over 20 ms,
 * GPU mean 736 MHz, against the same frame with no race at 50 calls, p99
 * 16.74 ms, 0.27 %, 736 MHz — the race costs nothing the tablet can measure.
 *
 * ⚠️ **58 → 54 with #3319**: the frozen frame's own 50 → 46
 * ({@link REALISTIC_VILLAGE_DRAW_CALLS}, the village's street trees), and the
 * race's eight on top, unmoved. Measured 2026-12-01 in the pinned Chromium:
 * 54 calls and 184 912 triangles. The tablet's reading above is the 58
 * frame's.
 *
 * ⚠️ **54 → 53 with #4640**: the frozen frame's own 46 → 45, and the race's
 * eight on top, unmoved. Measured 2026-12-22 in the pinned Chromium: 53
 * calls and 187 408 triangles.
 *
 * ⚠️ **53 → 51 with #5002**: the frozen frame's own 45 → 43, and the race's
 * eight on top, unmoved. Measured 2026-12-27 in the pinned Chromium: 51
 * calls and 183 566 triangles.
 *
 * ⚠️ **51 → 50 with #5034**: the frozen frame's own 43 → 42, and the race's
 * eight on top, unmoved. Measured 2026-12-28 in the pinned Chromium: 50
 * calls and 177 834 triangles.
 *
 * ⚠️ **A third village ceiling, not a reuse.** {@link REALISTIC_VILLAGE_DRAW_CALLS}
 * stays frozen at 42 (D-10.3) and {@link DELIVERY_VILLAGE_DRAW_CALLS} at 45;
 * this neither reuses nor changes either, and it is never the stylised
 * world's {@link LAP_RACE_SCENE_DRAW_CALLS}. It applies only while a
 * realistic frame carries a lap race (`port.ts` §`SceneFrame.lapRace`);
 * {@link villageDrawCallCeiling} is the one place that choice is made.
 *
 * ## Where the number comes from
 *
 * #1689's frame — the village road's hold on Halloween, the top rung held —
 * carrying #1972's worst case: the rider and seven bots, five of the eight
 * hit, every pick-up point of a three-lap race of 40 m laps and ten puddles
 * (`browser/realistic/lap-race.ts`): **58** calls and 187 212 triangles, on
 * a Mac in the pinned Chromium, 2026-11-01, against 50 and 164 474 on the
 * same frame with no race. The eight it adds are the belt's three instanced
 * calls (#1902); one realistic body, because the ordinary frame's pacer
 * gives way to the two bots nearest the rider, which wear the realistic body
 * as a room's two nearest riders do (`three-renderer.ts`
 * §`RiderDetail`, #783); and the stylised riders' four instanced
 * meshes, which draw the other five bots. ⚠️ **The pacer gives way in the
 * product too**: a race starts without the pacer a rider chose
 * (`GameView.tsx`, held by `lap-race-wiring.test.tsx`), because a pacer kept
 * would be a fourth realistic body and one call over this figure. Nothing is rounded up past it, for
 * {@link DELIVERY_VILLAGE_DRAW_CALLS}' reason: none of the eight moves with
 * the pieces' number or place. Counted at the WebGL entry points by
 * `realistic-lap-race.browser.spec.ts` §"#1971".
 *
 * ⚠️ **The call count is the desktop half.** It does not depend on the GPU,
 * so the pinned Chromium counts what the tablet would; what the calls COST
 * there is the tablet step, which the owner reads against this number.
 *
 * @test-facing held by `realistic-lap-race.browser.spec.ts` §"#1971", which
 * counts the race's village frame at the WebGL entry points, and by
 * `realistic-budget-lap-race.test.ts`; nothing in the product applies a
 * draw-call ceiling at run time
 */
export const LAP_RACE_VILLAGE_DRAW_CALLS = 50;

/**
 * Which village ceiling a frame is held to — #1815, DL6b: the Delivery
 * ceiling while the frame carries a round, since #1971 the lap race's while
 * it carries a race, and the frozen one on every other frame. A round or a
 * race with nothing in view is still running. A frame never carries both: a
 * ride runs one mode (`GameView`).
 *
 * @test-facing the owner's page publishes it for the frame it drew
 * (`realistic-harness.ts`), and `realistic-delivery.browser.spec.ts` and
 * `realistic-lap-race.browser.spec.ts` §"#1971" hold that frame to it;
 * `realistic-budget-village.test.ts` holds an ordinary frame one call over
 * {@link REALISTIC_VILLAGE_DRAW_CALLS} to be over it
 */
export function villageDrawCallCeiling(frame: Pick<SceneFrame, 'delivery' | 'lapRace'>): number {
  if (frame.lapRace !== undefined) return LAP_RACE_VILLAGE_DRAW_CALLS;
  return frame.delivery === undefined ? REALISTIC_VILLAGE_DRAW_CALLS : DELIVERY_VILLAGE_DRAW_CALLS;
}

/**
 * The stylised world's own draw-call budget — #240's NFR-2: the scenery-free
 * frame `game-harness.ts` draws at the start line at the contact rung,
 * **11** calls. `game.browser.spec.ts` §`SCENE_DRAW_CALLS` writes it out as
 * the sum of its terms, so a red run says which term moved, and holds that
 * sum equal to this; it is restated here only so that
 * {@link stylisedSceneDrawCallCeiling} can choose between it and
 * {@link LAP_RACE_SCENE_DRAW_CALLS}.
 *
 * @test-facing held equal to the spec's sum by `game.browser.spec.ts`, and
 * read by `realistic-budget-lap-race.test.ts`
 */
export const STYLISED_SCENE_DRAW_CALLS = 11;

/**
 * The most draw calls the stylised world's scenery-free frame may make
 * **while a lap race runs** — #1903, ADR 0060 D-10.2: **14**, approved by
 * the owner, 2026-10-31 (desktop measurement; tablet reading after #1906).
 *
 * ⚠️ **The stylised world's, not the village's.** ADR 0060 D-14 Q5 chose the
 * stylised world first, so the ceiling sits beside that world's own budget,
 * {@link STYLISED_SCENE_DRAW_CALLS}, as Delivery's sits beside the village's.
 * {@link REALISTIC_VILLAGE_DRAW_CALLS} stays frozen at 42 and
 * {@link DELIVERY_VILLAGE_DRAW_CALLS} at 45: this neither reuses nor
 * changes either, and {@link villageDrawCallCeiling} never returns it.
 *
 * ⚠️ **It applies only while a frame carries a lap race**
 * (`port.ts` §`SceneFrame.lapRace`); every other stylised frame is held to
 * {@link STYLISED_SCENE_DRAW_CALLS}. {@link stylisedSceneDrawCallCeiling} is
 * the one place that choice is made.
 *
 * ## Where 14 comes from
 *
 * The scenery-free frame's 11, plus the three calls `three-renderer.ts`
 * §`LapRaceBelt` adds (#1902): one instanced call each for the pick-up
 * points, the puddles and the hit effects, whatever their count. The race's
 * seven bots add none: they are instances of the riders' four meshes (#368).
 * Measured by `game.browser.spec.ts` §"#1903" on that frame carrying the rider
 * and seven bots, five hit, every pick-up point of a three-lap race and ten
 * puddles. Nothing is rounded up past it, for {@link DELIVERY_VILLAGE_DRAW_CALLS}'
 * reason: the belt's count does not move with the pieces' number or place.
 *
 * ⚠️ **The call count is the desktop half.** It does not depend on the GPU,
 * so the pinned Chromium counts what the tablet would; what the three calls
 * COST there is the tablet step for #733, which the owner reads against
 * this number while #1523 holds the tablet's GPU at its ceiling.
 *
 * @test-facing held by `game.browser.spec.ts` §"#1903", which counts the lap
 * race's frame at the WebGL entry points, and by
 * `realistic-budget-lap-race.test.ts`; nothing in the product applies a
 * draw-call ceiling at run time
 */
export const LAP_RACE_SCENE_DRAW_CALLS = 14;

/**
 * Which ceiling a stylised scenery-free frame is held to — #1903: the lap
 * race's while the frame carries one, and the stylised world's own on every
 * other frame, Delivery's included. A race with nothing in view is still a
 * race running.
 *
 * @test-facing `game.browser.spec.ts` holds the lap race's frame and the
 * ordinary one to it, and `realistic-budget-lap-race.test.ts` holds an
 * ordinary frame one call over 11 to be over it
 */
export function stylisedSceneDrawCallCeiling(frame: Pick<SceneFrame, 'lapRace'>): number {
  return frame.lapRace === undefined ? STYLISED_SCENE_DRAW_CALLS : LAP_RACE_SCENE_DRAW_CALLS;
}

/**
 * The trees as they were drawn before #617 — the nearest six as full meshes,
 * a hard swap to the impostor, no middle level and no band — ranked together,
 * as {@link REALISTIC_TREE_LEVELS} ranks them.
 *
 * @test-facing the browser gate's control: `game-harness.ts` draws the same
 * view with it, whose triangles must be at least 9 000 more (60 000 until
 * #1283, the scans' figure: `game.browser.spec.ts` §`TRIANGLES_FALL_AT_LEAST`),
 * and whose hand-over must jump; `realistic-budget.test.ts` holds the same
 * floor off the committed files for every set that ships (#1293); the product
 * never draws with it
 */
export const HARD_SWAP_TREE_LEVELS: TreeLevels = {
  near: 6,
  middle: 0,
  dithered: false,
  handOverSeconds: 0,
  handOverFrames: 1,
  rankOnly: 'visible',
};

/**
 * How many structures a realistic frame may carry: **36** — on every
 * `quality.ts` §`REALISTIC_LADDER` rung (six since #4933), where the
 * stylised rungs its top and floor are copied from carry 240 and 120. #506, option 2 of the three it names.
 *
 * ## Where 36 comes from
 *
 * It is what is left of {@link REALISTIC_FRAME_TRIANGLES} once every other
 * worst case is in, divided by a structure's own ceiling:
 *
 * | Part of the worst frame | Triangles |
 * |---|--:|
 * | Vegetation, every near slot its heaviest file | 232 692 |
 * | Three riders, the body's file and the bicycle as built (8 998 + 5 308) | 42 918 |
 * | Left for the structures | 24 390 |
 * | ÷ {@link REALISTIC_TRIANGLES}' `structure`, 640 | 38.1 |
 *
 * and 36 rather than 38, so the frame holds with 1 350 triangles to spare at
 * the ceiling — 3 510 at today's heaviest structure, a church at 580. Chosen,
 * not measured on a device, like every figure here.
 *
 * ⚠️ **Since #617 the vegetation line is 168 692**, not 232 692: the trees
 * have a middle level ({@link REALISTIC_TREE_LEVELS}) — two full trees at
 * 28 000 and six middle ones at the committed files' heaviest, 5 998 — with
 * the shrubs and rocks unchanged (47 904 + 28 800). The worst frame is 234 650
 * with every structure at its ceiling, 65 350 under the figure — the table
 * above is how 36 was reached and is kept as that record. The 36 did NOT move
 * with it: {@link REALISTIC_TREE_LEVELS} says why the freed triangles wait for
 * the tablet row.
 *
 * ## Why this option, and what it costs
 *
 * - **Option 1**, detail by distance — the nearest buildings detailed and a
 *   plain block beyond — **does not fit on its own**: the plainest shape
 *   `buildings.ts` builds is up to 98 triangles (a barn with no openings) and
 *   a fence is 84, so 240 structures with no detail at all are about 23 500,
 *   which is the whole of the room, and one detailed building fits beside
 *   them. It would also add a mesh per surface per plain shape, where #506
 *   asked for fewer.
 * - **Option 3**, raising the frame's figure, needs the post-#500 frame's
 *   WORST case measured on the tablet first. Validation 0002 Part AA's AA3
 *   measured one view beside a farmstead, which says nothing about a village
 *   at 240 structures, and its own row says so.
 * - **So this.** It is one number on two rungs, it moves no mesh, and it
 *   takes the far field boundaries rather than the houses:
 *   `settlements.ts` §`structuresAt` lists every building and signpost before
 *   any wall, hedge or fence, and a village is at most 22 buildings and two
 *   signposts. What a rider in the realistic world loses is the walls a field
 *   or two up the road; the stylised world keeps its 240.
 *
 * ⚠️ **The riders' bicycle is counted as built, not at its ceiling**, and that
 * moved with this: the frame sum read the bicycle's ceiling of
 * 12 000 where every other term was the committed or built asset, which
 * overstated three bicycles by 20 076. The ceiling still holds the bicycle
 * (`realistic-renderer.test.ts`); the frame counts what is drawn, so a bicycle
 * grown towards its ceiling is a red frame test rather than a frame nobody
 * summed.
 */
export const REALISTIC_STRUCTURE_ITEMS = 36;

/**
 * The most instanced meshes the realistic STRUCTURES may cost: **35** — #482,
 * from #481's review (finding 6), which found the figure bounded and stated
 * nowhere; and since #500, which gave every building two shapes and dressed
 * its frames in timber and its panes in glass.
 *
 * `three-renderer.ts` §`RealisticStructureBelts` builds one belt a surface and,
 * in each, one mesh for every kind **and shape** that wears that surface — so
 * the count is the (surface, kind, shape) triples `buildings.ts` and
 * `realistic-assets.ts` §`REALISTIC_BUILDING_SURFACES` produce, and the pairs
 * of §`REALISTIC_BOUNDARY_PARTS`: a house 4 surfaces (brick, tiles, timber,
 * glass), a church 4 (stone, slate, timber, glass), a row of shops 4 (brick,
 * slate, timber, glass), a barn 2 (timber, iron) and a shed 1, each in two
 * shapes — 30 — and a wall, a hedge and a fence 1 each and a signpost 2;
 * and since #3252 a fence 2 (below).
 *
 * ⚠️ **15 → 35 with #500, deliberately, and what it costs is not 20 draw
 * calls.** A mesh with no instance this frame is not drawn (three's
 * `renderInstances` returns early on a count of zero), so the calls a frame
 * spends are the (surface, shape) pairs of the buildings actually in view: a
 * farmstead of one house, a barn and a shed is 4 + 2 + 1 = 7 where it was
 * 2 + 2 + 1 = 5, and a village showing both shapes of house, a row of shops
 * and a church is at most 8 + 4 + 4 = 16 where it was 2 + 3 + 2 = 7. The
 * glass is a surface of its own because it is a material of its own, and it
 * costs no texture. What those calls cost on the tablet is validation 0002
 * Part AA step AA3, run on 2026-09-23 with buildings in frame: **35 draw
 * calls** for the whole frame and **GPU 5 / 8 / 12 ms** at p50 / p90 / p99 —
 * Part Z's own p90 before #500 added a mesh. That is what #506 asked this
 * figure to be justified against, and it is why the figure is kept rather
 * than reduced — **for a farmstead**, which is what that view held and which
 * spends 7 of these meshes. A village spends up to 16 and was not in it;
 * validation 0002 Part AE is the row that takes one. #506's cut to the
 * structures' COUNT ({@link REALISTIC_STRUCTURE_ITEMS}) can only lower the
 * calls a frame spends, never raise them.
 *
 * ⚠️ **A statement of what is built, not a measurement of what it costs.**
 * What this number buys is that a new structure kind, surface or shape GROWS
 * it visibly: the test counts the meshes the real belts build, so an added one
 * is a red test and an edit here, rather than a draw call nobody decided to
 * spend.
 *
 * ## 35 → 36 with #3252, by the owner's ruling of 2026-11-26
 *
 * The fence has a second shape: the built fences, a close-board timber fence
 * and a highway noise barrier, in one mesh between them (`three-renderer.ts`
 * §`builtFenceGeometry`). It is one mesh and not none because the other way
 * to draw them, folded into the field fence's mesh as the chain-link is, put
 * 216 triangles on every fence in every frame and took the Delivery village
 * over {@link DELIVERY_VILLAGE_FRAME_TRIANGLES}; and one and not two because
 * the two fold into each other. What it costs a frame is ONE draw call where
 * a built fence stands — beside mapped allotments or a garden, or along a
 * mapped highway past built-up land — and nothing anywhere else: the named
 * views' ceilings ({@link REALISTIC_WOODED_DRAW_CALLS},
 * {@link REALISTIC_VILLAGE_DRAW_CALLS}, {@link DELIVERY_VILLAGE_DRAW_CALLS})
 * are untouched, and the frames they are held at draw none.
 *
 * ADR 0099 D-4 item 3 says no draw-call ceiling is raised for a model without
 * a tablet measurement first. This figure is, in its own words above, "a
 * statement of what is built" that an added shape is meant to grow by an
 * edit here; but it does bound draw calls, so whether it may stand at 36 was
 * the owner's to rule on, and was put to the owner on the pull request.
 *
 * **The owner's ruling, 2026-11-26**, as the maintainer session recorded it
 * on pull request #3274
 * ([comment](https://github.com/openzigs/onyourleft/pull/3274#issuecomment-7207127166)),
 * verbatim: *"`REALISTIC_STRUCTURE_MESHES` 36 is allowed for the timber fence
 * and noise barrier. The tablet frame check on the trees ride confirms it; if
 * frames suffer there, the two come out. Record this beside the constant."*
 * So 36 stands, for those two fences and nothing else, and it rests on that
 * ride: no figure from it is recorded here, and a frame that suffers there
 * takes the two fences out and this back to 35.
 *
 * @test-facing held by `three-renderer.test.ts` §"#482", which counts the
 * meshes `RealisticStructureBelts` actually builds against it
 */
export const REALISTIC_STRUCTURE_MESHES = 36;

/**
 * The triangles the realistic structures may spend in a frame, procedural and
 * mapped together — #1549, #1538's P-12: **23 040**,
 * {@link REALISTIC_STRUCTURE_ITEMS} at {@link REALISTIC_TRIANGLES}' `structure`.
 * It is the structure term `realistic-budget.test.ts` has summed since #506,
 * and it is NOT raised for mapped buildings: they share it with the frame's
 * procedural structures, the two ranked together by distance from the road
 * ahead, nearest first (#1586, #2429, `three-renderer.ts`
 * §`refillMappedBuildings`) — since #2655 not the field boundaries, which take
 * only what the buildings leave. It is also the capacity, in
 * triangles, of the one buffer the belt preallocates, so no plan list,
 * however long, can grow it.
 *
 * **Each drawn mapped building carries a ground blob** — #1657, the
 * follow-up #1553's by-eye pass asked for: the minimum-area rectangle of its
 * footprint, worked out once a refill (`three-renderer.ts`
 * §`MappedBuildingBelt.grounded`). They are two triangles each, counted in
 * {@link REALISTIC_GROUND_BLOBS} (which rose by {@link MAPPED_BUILDING_MAX},
 * the owner's ruling (d) of 2026-10-24) and not in this term.
 */
export const MAPPED_BUILDING_TRIANGLES = REALISTIC_STRUCTURE_ITEMS * REALISTIC_TRIANGLES.structure;

/**
 * The most triangles ONE building model may have — #3251, ADR 0099 D-4.2:
 * **3 000**, *"no heavier than the heaviest house committed today"*, which is
 * the brick shop at 2 946. The house models are not held to
 * {@link REALISTIC_TRIANGLES}' 640 each: by the owner's ruling on #1585 they
 * pool {@link MAPPED_BUILDING_TRIANGLES}, and until this constant nothing
 * bounded one of them but that whole term, 23 040. So a model of 20 000
 * triangles passed every gate and left the frame room for one building.
 *
 * It is a ceiling on a FILE, and adds nothing to the frame's sum: a frame's
 * models are still ranked inside {@link MAPPED_BUILDING_TRIANGLES} with every
 * other structure (`mapped-buildings.ts` §`selectMappedBuildings`). ADR 0099
 * D-4.3 holds for it as for every ceiling here: a new model fits it, and it
 * is not raised to make one fit without a tablet measurement recorded first.
 *
 * @test-facing held by `realistic-budget.test.ts` §"keeps every building
 * model at or under one building's triangles", which reads each committed
 * house model back off disk against it
 */
export const REALISTIC_BUILDING_MODEL_TRIANGLES = 3_000;

/**
 * The most mapped buildings the realistic world draws at once — #1549:
 * **36**, ADR 0054 D-5.6's cap, {@link REALISTIC_STRUCTURE_ITEMS}' figure:
 * the nearest 36 footprints, and no more until #1523's fix and a measured
 * number raise it (owner ruling, 2026-10-22, on #1549's pull request). Most
 * are boxes of a few dozen triangles, so 36 of them fit well inside
 * {@link MAPPED_BUILDING_TRIANGLES}, and this count is the cap that bites
 * first. Written as the number, not as {@link REALISTIC_STRUCTURE_ITEMS}, so
 * that raising the procedural structures' count does not raise this one.
 *
 * ⚠️ **It was 240 in #1549's first draft**, read from the stylised world's
 * `scatter.ts` §`STRUCTURE_MAX_ITEMS`; the owner did not approve that reading
 * of D-5.6. A reviewer who remembers 240 is reading that draft.
 */
export const MAPPED_BUILDING_MAX = 36;

/**
 * A city centre's far-level cap — #1638, ADR 0054 D-5.6: **off**
 * (`undefined`), so every ride draws at most {@link MAPPED_BUILDING_MAX}
 * mapped buildings, as before #1638.
 *
 * When it holds a number, a refill draws up to that many, and every building
 * past {@link MAPPED_BUILDING_MAX} is one that stands beside a `city-centre`
 * stretch of route (`urban-class.ts`) AND is drawn at its far level, beyond
 * {@link MAPPED_BUILDING_NEAR_METRES} (`mapped-buildings.ts`
 * §`selectMappedBuildings`). A near building, and every building outside a
 * city centre, stays inside the 36. {@link MAPPED_BUILDING_TRIANGLES},
 * {@link MAPPED_BUILDING_DRAW_CALLS} and {@link REALISTIC_GROUND_BLOBS} hold:
 * the extra far boxes share the one triangle term and the six surfaces, and
 * carry no ground blob.
 *
 * ⚠️ **No number is chosen here in advance.** D-5.6 lets the cap rise only
 * to a number measured with Part AH on the tablet against #1523's after-row,
 * recorded here with that measurement. The owner's page takes a candidate
 * from its URL (`browser/realistic/config.ts` §`cityfar`) so one build can
 * take the before row, the after row and a row at the candidate (validation
 * 0002, AE5). Until those rows are posted on #1638 and the owner rules, this
 * stays off.
 */
export const MAPPED_BUILDING_MAX_CITY_FAR: number | undefined = undefined;

/**
 * How many of the {@link REALISTIC_NEAR_MESHES} rocks have no ground blob —
 * #5002: the **two** furthest, of twelve. Eight trees may be drawn as meshes
 * where six were ({@link REALISTIC_TREE_LEVELS}), each with a blob, and
 * {@link REALISTIC_GROUND_BLOBS} is the owner's number and does not move: what
 * the trees took is taken off the smallest things that had one.
 */
export const REALISTIC_ROCKS_UNGROUNDED = 2;

/**
 * How many ground blobs a realistic frame may draw — #620: **98**, one under
 * every item the realistic world draws as a MESH but the furthest rocks, every
 * structure it may carry and, since #1657, every mapped building it draws. `three-renderer.ts`
 * §`GroundBlobBelt` is built with exactly this capacity.
 *
 * | Casters | Blobs |
 * |---|--:|
 * | Trees at the full or middle level ({@link REALISTIC_TREE_LEVELS}: 2 full, 6 middle) | 8 |
 * | Shrubs and rocks drawn as meshes ({@link REALISTIC_NEAR_MESHES}, less {@link REALISTIC_ROCKS_UNGROUNDED}) | 8 + 10 |
 * | Structures ({@link REALISTIC_STRUCTURE_ITEMS}) | 36 |
 * | Mapped buildings ({@link MAPPED_BUILDING_MAX}) — #1657 | 36 |
 *
 * ⚠️ **A tree drawn as its impostor has none**, and one on its way to a mesh
 * has as much of a blob as of a mesh (#5002). #620's ceiling was 124 triangles, the first 62 at two
 * each; the owner's ruling (d) of 2026-10-24 on #1657 let it rise by up to 36
 * blobs for the mapped buildings, so it is 196.
 *
 * ⚠️ **The mapped buildings have their own 36**, not a share of the
 * structures'. The refill holds the two to one structure term, but #1657's
 * research could not confirm that their blobs never pass 36 between them in
 * one frame, and the belt reads the mapped list last, so a shared cap would
 * drop the town's blobs first. A list of their own removes the question.
 * Written as the sum, so lowering {@link MAPPED_BUILDING_MAX} lowers it.
 *
 * #4876: a composed route's lamps and benches near the rider have a blob too,
 * read last of all and only in the slots every caster above leaves
 * (`three-renderer.ts` §`setOutCasters`), so the number is what it was.
 *
 * ⚠️ **They are counted in the frame's triangles**:
 * `realistic-budget.test.ts` adds `REALISTIC_GROUND_BLOBS × 2` to the worst
 * frame, and holds the sum under {@link REALISTIC_FRAME_TRIANGLES}.
 */
export const REALISTIC_GROUND_BLOBS =
  REALISTIC_TREE_LEVELS.near +
  REALISTIC_TREE_LEVELS.middle +
  REALISTIC_NEAR_MESHES.shrub +
  REALISTIC_NEAR_MESHES.rock -
  REALISTIC_ROCKS_UNGROUNDED +
  REALISTIC_STRUCTURE_ITEMS +
  MAPPED_BUILDING_MAX;

/**
 * Nearer than this a mapped building is drawn whole; further, at its far
 * level, its walls, plinth (#2761) and roof only — #1549: **150 m**.
 */
export const MAPPED_BUILDING_NEAR_METRES = 150;

/**
 * How far from the rider a mapped building is drawn at all — #1549: **400 m**,
 * `terrain.ts` §`VIEW_AHEAD_METRES`, the road's own reach.
 */
export const MAPPED_BUILDING_REACH_METRES = 400;

/**
 * How far along the route the rider rides between two refills of the mapped
 * buildings — #1549: **100 m**, about ten seconds at 36 km/h. The set is
 * rebuilt only when the rider's chunk changes, never per frame.
 */
export const MAPPED_CHUNK_METRES = 100;

/**
 * How far up the route from the rider a refill ranks the mapped buildings
 * by — #2429: **200 m**, two chunks. A refill draws the buildings nearest
 * the road the rider is about to ride, not the nearest to where the rider
 * stands, so at the end of its chunk the set still reaches a chunk ahead.
 *
 * Ranked from the rider alone, the nearest {@link MAPPED_BUILDING_MAX} of a
 * dense town (`footprint-fixtures-testing.ts` §`rowTownFixture`) stood
 * within about 45 m either way and behind as much as ahead, and were held
 * for {@link MAPPED_CHUNK_METRES}: half of its buildings first drew within
 * 10 m of the rider, and a tenth only once they were behind it.
 */
export const MAPPED_RANKED_AHEAD_METRES = 2 * MAPPED_CHUNK_METRES;

/**
 * The most draw calls the mapped buildings may spend — #1549: **6**, whatever
 * their count. The belt is one mesh with at most this many groups, one a
 * surface; a building whose surfaces would open a seventh waits for a refill
 * nearer it (`mapped-buildings.ts` §`selectMappedBuildings`).
 *
 * ⚠️ **Since #1585 the house models are counted INSIDE it, not added to it**:
 * every model drawn is one more mesh in one material, one call whatever their
 * count, and a refill that draws any opens at most five surfaces. So a town
 * with models in reach is still at most six calls, and the frame's other
 * ceilings are unchanged.
 */
export const MAPPED_BUILDING_DRAW_CALLS = 6;

/**
 * How many OTHER real riders in a room wear the realistic body — #783: **2**,
 * the nearest two in view, each kept until another is clearly nearer (#5003).
 * `rider-detail.ts` §`RiderDetail` is the rule.
 *
 * ⚠️ **Small on purpose, and this is not #681.** #681 (a pack of ~10 computer
 * riders with a rider level of detail) is blocked on the tablet showing room
 * for it; two remote bodies are 28 612 triangles (a body at 8 998 and a
 * bicycle at 5 308, twice), which the worst frame below has room for with the
 * stylised riders beside them, and nothing more is spent until the tablet has
 * measured a room.
 */
export const REALISTIC_REMOTE_RIDERS = 2;

/**
 * How many more remote riders a realistic frame draws, with the STYLISED
 * rider (1 208 triangles each) — #783: **24**, and since #5003 **23**, with the
 * last kept for a rider who is changing bodies, below. Beyond those, a realistic frame
 * draws no more remote riders; the stylised world draws the room's whole K.
 *
 * | Part of the worst frame | Triangles |
 * |---|--:|
 * | The worst frame #617 left, every structure at its ceiling (§`REALISTIC_STRUCTURE_ITEMS`) | 234 650 |
 * | The gantries and the ground blobs at their ceilings | 1 124 |
 * | Two realistic remote riders, 2 × (8 998 + 5 308) | 28 612 |
 * | Left under {@link REALISTIC_FRAME_TRIANGLES} | 35 614 |
 * | ÷ the stylised rider's 1 208 | 29.5 |
 *
 * and 24 rather than 29, so the frame holds with about 6 600 triangles to
 * spare. `realistic-budget.test.ts` §"#783" re-adds it from the committed
 * files; the browser gate counts it with #616's counter.
 *
 * ⚠️ **23 is not a smaller share: it is 24 with one held back.** Since #5003 a
 * rider in view dissolves from the realistic body to the stand-in and is an
 * instance of both while they do (`rider-detail.ts`), one rider at a time. A
 * full room with the park belts is 30 triangles under
 * {@link REALISTIC_REMOTE_TRIANGLES}, so a 25th stand-in does not fit; and
 * leaving the farthest out for as long as somebody dissolves would have them
 * blink, which is what #5003 is about.
 */
export const REALISTIC_REMOTE_STYLISED_RIDERS = 23;

/**
 * What a room's remote riders may add to a realistic frame, in triangles —
 * #783: **64 226** when it was set, all that the worst frame above leaves under
 * {@link REALISTIC_FRAME_TRIANGLES} (the first two rows of
 * {@link REALISTIC_REMOTE_STYLISED_RIDERS}' table). The rule spends 57 604 of
 * it at most; the browser gate counts what a frame with a full room actually
 * added with #616's counter and holds it here, and its control — every remote
 * rider drawn — must not fit.
 *
 * **64 726** since #2688 (maintainer decision of 2026-11-21, recorded on #2950
 * and #2845): #2845's heavier rider and bike and #2688's 800 park-field
 * triangles together came to 64 720, 494 over 64 226. Both were in combo build
 * `4439ea908`, and the owner's tablet ride on it on 2026-11-21 held 60 fps
 * (median frame 16.6 ms), so this was raised by the overage rounded up to the
 * next 100 rather than either look being trimmed.
 *
 * **66 526** since #2849 (owner rulings of 2026-11-18 on PR #2842's proposals
 * 2 and 3: "Yes" to feet for the stylised rider and "Yes" to a thinner dark
 * seat post at 24 more triangles a bicycle). The stylised rider went from
 * 1 256 to 1 328 triangles — two feet of 24 and a seat post of 24 — and the
 * realistic bicycle from 5 332 to 5 356, so a full room adds 24 × 72 + 2 × 24
 * = 1 776: 66 496 with the park belts, 1 770 over 64 726. Raised by the
 * overage rounded up to the next 100, #2688's form. ⚠️ **ADR 0099 D-4 (3)
 * wants a tablet measurement recorded before a whole-world ceiling is raised**:
 * #2849's own tablet frame check is that measurement: owner's tablet,
 * 2026-12-01, moving ride, combined build: median 60 fps, low 45. No draw
 * call is added: the feet are instances of the legs' mesh and the post is in
 * the bicycle's merged geometry.
 *
 * **63 194** since #5037, lowered by the 2 × (5 356 − 3 690) triangles that two
 * remote riders on the road bike's cheaper level no longer draw. The rider's
 * own bicycle takes them ({@link AERO_BIKE_TRIANGLES}): left here, they would
 * have been counted twice.
 *
 * @test-facing held by `realistic-budget.test.ts` §"#783" and
 * `game.browser.spec.ts` §"#783"
 */
export const REALISTIC_REMOTE_TRIANGLES = 63_194;

/**
 * The most triangles a realistic frame may submit: **300 000**, about 1.2 times
 * the all-on 252 024 #457 drew on the tablet. What it is held against is the
 * worst case the caps above allow — every near slot filled with the heaviest
 * shape of its kind, three riders, and since #506
 * {@link REALISTIC_STRUCTURE_ITEMS} structures each its heaviest shape —
 * rather than any frame in particular. The corridor, the terrain and the water
 * sit under it on both worlds and are not counted here, because they do not
 * change with the world.
 *
 * ⚠️ **Until #506 the structures were left out too**, on the argument
 * {@link REALISTIC_TRIANGLES}' `structure` note now retracts, and the worst
 * frame since #500 was about 450 000.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export const REALISTIC_FRAME_TRIANGLES = 300_000;

/**
 * The most triangles a frame's golf courses and cemeteries may add — #2685:
 * **5 120**, `park-dressing.ts` §`PARK_DRESSING_CAPACITY` (512) boxes — the
 * headstones, the cemetery wall's pieces, and the flags and their poles — at
 * the belt's box of 10 triangles, its floor left out (`three-renderer.ts`
 * §`PARK_PIECE_TRIANGLES`). The realistic world's alone, so counted INSIDE
 * {@link REALISTIC_FRAME_TRIANGLES}' worst frame by that constant's own rule;
 * the stripes, greens, bunkers and paths are the ground's shader and add none.
 *
 * ⚠️ **Sized to fit, not the other way round.** The worst frame with a room's
 * remote riders in it ({@link REALISTIC_REMOTE_STYLISED_RIDERS}) left about
 * 6 600 triangles, and this is what fits in them; the capacity was set from
 * it, so a dense cemetery draws its nearest stones and leaves the far ones
 * to the ground's paths. A frame with neither in reach draws none and makes
 * no call. The tablet's reading is the owner's (#733).
 *
 * @test-facing held by `realistic-budget.test.ts` (the worst frame, both
 * cases) and `park-dressing-belt.test.ts` (the belt as built)
 */
export const REALISTIC_PARK_DRESSING_TRIANGLES = 5_120;

/**
 * The most triangles a frame's pitches and playgrounds may add — #2688:
 * **800**, `park-fields.ts` §`PARK_FIELD_CAPACITY` (80) boxes — a pitch's
 * lines, goals, net, hoops or backstop and a playground's structures — at the
 * park belt's box of 10 triangles, drawn in the same call after the golf and
 * cemetery pieces. The realistic world's alone, so counted INSIDE
 * {@link REALISTIC_FRAME_TRIANGLES}' worst frame.
 *
 * ⚠️ **Its own term, because {@link REALISTIC_PARK_DRESSING_TRIANGLES} was
 * spent at its capacity.** With a room's remote riders in it, the golf and
 * cemetery pieces left 882 triangles of {@link REALISTIC_REMOTE_TRIANGLES};
 * this is what fits in them, measured by `realistic-budget.test.ts` (1 280
 * did not: 398 over). No budget above is raised. The tablet's reading is the
 * owner's (#733).
 *
 * @test-facing held by `realistic-budget.test.ts` (the worst frame, both
 * cases) and `park-dressing-belt.test.ts` (the belt as built)
 */
export const REALISTIC_PARK_FIELD_TRIANGLES = 800;

/**
 * The most pieces of railway track a frame draws — #3253 (`rail-track.ts`):
 * **27**, nearest the rider first, each at most 40 m of one mapped line, so
 * 1 080 m of track in view. It was 32 until a bridge's girder, railing and
 * capped piers were drawn (the owner's ruling of 2026-11-26 on #3270): the
 * heaviest piece grew, and the pieces a frame draws fell so that
 * {@link REALISTIC_RAIL_TRACK_TRIANGLES} did not rise.
 */
export const RAIL_TRACK_PIECES_PER_FRAME = 27;

/**
 * How many of those may carry their sleepers and their rails' three faces:
 * the nearest **8**, and only within `rail-track.ts` §`RAIL_TRACK_NEAR_METRES`
 * of the rider. The rest draw a sleeper-toned strip and each rail's one
 * upright face.
 */
export const RAIL_TRACK_NEAR_PIECES = 8;

/**
 * The most triangles a piece with its sleepers is: **420**, a bridge's open
 * span. Ten steps of crown (2), of a fascia each side — the ballast's edge,
 * the girder's web, its flange, the railing and a stiffener, five quads a
 * side (20) — and of two rails of one face (4) are 260; 40 m holds at most 67
 * sleepers of one quad (134); and at most three piers of a shaft and a cap
 * (8 each: 24): 418. A piece that holds a span's end has a step fewer of
 * fascia and an abutment of a face, two wings, the bank's front and its two
 * corners (12), and is under that. A piece on the ground is at most 350: ten steps of bed
 * (6) and of two rails of three faces (12), the sleepers, and a level
 * crossing's two cuts at the carriageway's edges (`rail-track.ts`
 * §`CROSSING_CUTS_PER_PIECE`: 36).
 */
export const RAIL_TRACK_NEAR_PIECE_TRIANGLES = 420;

/**
 * The most a piece without is: **152**, a bridge's open span. Ten steps of
 * crown (2) and of a fascia of three quads a side (12), and three piers of a
 * shaft alone (4 each); a span's end is an abutment's one face and the
 * bank's front (4) in place of a step's fascia. A piece on the ground is at most 144: ten steps of
 * bed (6), a strip (2) and two rails of one face (4), and the same two cuts
 * (24).
 */
export const RAIL_TRACK_FAR_PIECE_TRIANGLES = 152;

/** The most level crossings a frame stands signs at: the nearest **4**. */
export const RAIL_CROSSINGS_PER_FRAME = 4;

/**
 * The most triangles one level crossing's signs are: **120**. Each of its two
 * is a post (4), a crossbuck's two boards (4), a pair of lights (12) and a
 * gate (12) where the map tags them: 64 at the most, both ways.
 */
export const RAIL_CROSSING_FURNITURE_TRIANGLES = 120;

/**
 * The most triangles a frame's railway may add — #3253: **6 728**, the pieces
 * above at their heaviest and every crossing's signs. A class of its own, as
 * [ADR 0099](../../../../docs/adr/0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md)
 * D-4.1 asks of a thing no existing class fits: the track is built in code
 * (`rail-track.ts`) and is no model, so none of {@link REALISTIC_TRIANGLES}'
 * per-model ceilings is its.
 *
 * ⚠️ **No ceiling above is raised, and no mesh, material or texture is
 * added.** The track is side roads: `three-renderer.ts` §`SideRoadBelt` draws
 * it in the road's material in its ONE call. ⚠️ That mesh is hidden on a
 * frame with no side road in view, so a frame whose only side road is track
 * makes that one call where it made none: measured in the pinned Chromium on
 * `town=rail`, 33 to 34 calls beside the bridge, and 40 and 40 at a crossing,
 * where #2660's arm already drew. Like every side road, #2660's level
 * crossings and #2973's nearby streets (8 192 a frame), it is **outside
 * {@link REALISTIC_FRAME_TRIANGLES}' worst frame**, which counts none of the
 * road's mesh; unlike a village side road it is drawn only where a corridor
 * maps a railway, so only in the realistic world. So this number bounds the
 * track and is NOT evidence that a frame with track in it holds its rate: the
 * tablet's reading on a ride past a mapped line is the owner's, owed before
 * #3253 merges, and nothing here has measured it.
 *
 * @test-facing held by `rail-track.test.ts`, which builds the heaviest pieces
 * and a frame of more railway than fits, and counts the belt's own mesh
 */
export const REALISTIC_RAIL_TRACK_TRIANGLES =
  RAIL_TRACK_NEAR_PIECES * RAIL_TRACK_NEAR_PIECE_TRIANGLES +
  (RAIL_TRACK_PIECES_PER_FRAME - RAIL_TRACK_NEAR_PIECES) * RAIL_TRACK_FAR_PIECE_TRIANGLES +
  RAIL_CROSSINGS_PER_FRAME * RAIL_CROSSING_FURNITURE_TRIANGLES;

/**
 * The most triangles a frame's parked cars may add — #3278: **13 440**, in
 * ONE draw call of their own ({@link REALISTIC_PARKED_CAR_DRAW_CALLS}).
 *
 * | | triangles |
 * |---|--:|
 * | Near: `parked-cars.ts` §`PARKED_CARS_NEAR_MAX` cars, each the heaviest body with its four wheels (the hatchback's 336 and 4 × 28) | 12 × 448 = 5 376 |
 * | Far: the rest of §`PARKED_CARS_MAX`, each the heaviest body alone | 24 × 336 = 8 064 |
 *
 * ⚠️ **A hard bound, not an estimate**: `three-renderer.ts` §`ParkedCarBelt`
 * draws no more cars than that, and each car submits its OWN body's triangles
 * at its own level and no other's. That is the difference from a Delivery
 * round's cars, where every obstacle instance submits the whole roster
 * (`three-renderer.ts` §`DELIVERY_REALISTIC_OBSTACLE_TRIANGLES`, 1 637 an
 * instance since #3288): 36 cars there would be 58 932. A street's cars are mostly the
 * lighter saloon (200 and 312), so a real frame is well under this.
 *
 * ⚠️ **INSIDE {@link REALISTIC_FRAME_TRIANGLES}**, by that constant's own
 * rule: the cars are the realistic world's alone. `realistic-budget.test.ts`
 * adds this to the worst frame the caps allow — with a room's remote riders,
 * a full belt of park pieces and a holiday's decorations all in it at once —
 * and holds the sum; no ceiling above was raised to make the room. No file
 * and no texture: the bodies and the atlas are the committed
 * `realistic-assets.ts` §`REALISTIC_DELIVERY_CAR` and
 * §`REALISTIC_DELIVERY_CAR_ATLAS`, loaded since #2847, so the set's bytes do
 * not change.
 *
 * ⚠️ **Never on a Delivery frame**: a round's frame carries no parked car of
 * these (`scene.ts` §`SceneInput.parkedCars`), so
 * {@link DELIVERY_VILLAGE_FRAME_TRIANGLES} does not hold them. The tablet's
 * reading is the owner's (#733).
 *
 * @test-facing held by `realistic-budget.test.ts` (the worst frame, priced
 * off the committed file) and `parked-car-belt.test.ts` (the belt as built)
 */
export const REALISTIC_PARKED_CAR_TRIANGLES = 13_440;

/**
 * The draw calls a frame's parked cars may add — #3278: **1**, one merged
 * mesh however many cars and whichever bodies (`three-renderer.ts`
 * §`ParkedCarBelt`), and none on a frame that carries no car.
 *
 * ⚠️ **Not a call on the frozen village frame.** A procedural village has no
 * mapped driveway, apron or side street, so it has no parked car
 * (`parked-cars.ts`' header says why none stands at its kerb). The belt IS
 * built there since #4721 — on every realistic view's first frame, so that
 * its program is built before the ride — but a belt with no car is one
 * hidden mesh, and three makes no call for a mesh it does not draw: so
 * {@link REALISTIC_VILLAGE_DRAW_CALLS} stays exactly
 * 50 — `realistic-town.browser.spec.ts` §"#1689" still holds it to that,
 * measured at 50 with this belt in the build. The call is spent on mapped
 * land, which no frozen ceiling holds: measured in the pinned Chromium on
 * 2026-11-26, each frame one call and exactly the belt's triangles over the
 * same frame with `levers=-parked-cars` — a street of houses 43 → 44 calls
 * (7 cars, 2 522 triangles), a main street of shops 38 → 39 (33 cars,
 * 10 836). A city centre, whose pavements run to its building line, has no
 * car, and its frame is the 22 calls `realistic-mapped.browser.spec.ts`
 * holds inside {@link REALISTIC_WOODED_DRAW_CALLS}.
 *
 * @test-facing held by `parked-car-belt.test.ts`, which counts the meshes the
 * belt adds to a scene; nothing in the product applies a draw-call ceiling at
 * run time
 */
export const REALISTIC_PARKED_CAR_DRAW_CALLS = 1;

/**
 * The most triangles a frame's field life may add — #3286 (`field-life.ts`):
 * **11 880** since #4387 (6 120 before it), every slot priced at its class's
 * CEILING and not at what is built — `field-life.ts`
 * §`FIELD_ANIMALS_NEAR_MAX` (6) animals at {@link REALISTIC_TRIANGLES}'
 * `animal` (1 200), the rest of §`FIELD_ANIMALS_MAX` (30), 24, at
 * `animal-far` (150), and §`FIELD_BALES_MAX` (18) bales at `bale` (60). As
 * built, since #4387's modelled animals, the worst is 6 × 1 082 + 24 × 140 +
 * 18 × 52 = 10 788 (`three-renderer.ts` §`fieldLifeWorstTriangles`, on the
 * committed shapes), inside this figure. The 5 760 it rose by came out of the
 * fullest frame's headroom: with every term in it, that frame was 290 900 of
 * 300 000 and is 296 660.
 *
 * ⚠️ **INSIDE {@link REALISTIC_FRAME_TRIANGLES}**, by that constant's own
 * rule: the realistic world's alone. `realistic-budget.test.ts` adds it to the
 * fullest frame the caps allow, a street of parked cars included, and holds
 * the sum; no ceiling was raised to make the room. Since #3384 the shapes are
 * one GLB, `field_life.glb` (about 237 KB of {@link REALISTIC_BUILD_BYTES}
 * since #4387, 373 KB before it), with no texture.
 *
 * @test-facing held by `realistic-budget.test.ts` and `field-life-belt.test.ts`
 */
export const REALISTIC_FIELD_LIFE_TRIANGLES = 11_880;

/**
 * The draw calls a frame's field life may add — #3286: **1**, one merged mesh
 * of every cow, sheep and bale (`three-renderer.ts` §`FieldLifeBelt`), and
 * none on a frame that carries no piece.
 *
 * ⚠️ **Accounted against {@link REALISTIC_WOODED_DRAW_CALLS} (35), which is
 * not raised.** A piece stands only where a corridor was read — on a MAPPED
 * meadow, grassland or farmland, or since #4366 on the open ground the
 * corridor's land mask reads — so neither of the views that ceiling is held
 * at — the gate's wooded valley and the owner's page at `at=2550`, both
 * procedural, no corridor — builds the belt, and each makes the calls it
 * made; nor does the frozen village frame
 * ({@link REALISTIC_VILLAGE_DRAW_CALLS}). On mapped countryside the call
 * is one more than the same frame with the realistic page's `-field-life`
 * lever, and a field has none of a town's parked cars or a park's pieces.
 * ⚠️ **It may have moving cars, though** (#3283): a free ride or a workout on
 * a mapped route carries them, out of town too, and they draw in the parked
 * cars' belt and its one call ({@link REALISTIC_PARKED_CAR_DRAW_CALLS}), so a
 * countryside frame with a car in view and a piece in reach makes that call
 * as well: two over the same frame with neither. The views
 * {@link REALISTIC_WOODED_DRAW_CALLS} is held at are procedural, with no map
 * data and so no moving car, and do not move; no ceiling holds mapped
 * countryside, and nothing has measured that frame.
 *
 * @test-facing held by `field-life-belt.test.ts`, which counts the meshes the
 * belt adds to a scene; nothing in the product applies a draw-call ceiling at
 * run time
 */
export const REALISTIC_FIELD_LIFE_DRAW_CALLS = 1;

/**
 * The most triangles the town in the distance may submit — #4643: **6 000**,
 * some two hundred buildings' walls and roofs, INSIDE the structures' own term
 * ({@link MAPPED_BUILDING_TRIANGLES}): it is only ever given what the
 * mapped buildings, the frame's other structures and the billboards leave of
 * that (`three-renderer.ts` §`RealisticDrawing.updateScenery`), so the fullest
 * frame is no fuller for it and no ceiling moved.
 */
export const REALISTIC_SKYLINE_TRIANGLES = 6_000;

/**
 * The draw calls the town in the distance adds to a frame that shows any —
 * #4643: **1**. A frame with no mapped building further off than 170 m adds
 * none, so the wooded frame's ceiling and the frozen village's, which carry no
 * map data, are untouched.
 *
 * @test-facing held by `skyline-belt.test.ts`, which counts the meshes the
 * belt adds to a scene; nothing in the product applies a draw-call ceiling at
 * run time
 */
export const REALISTIC_SKYLINE_DRAW_CALLS = 1;

/**
 * What the far hills' picture may hold on the GPU — #4643's own ceiling,
 * inside {@link REALISTIC_TEXTURE_MEMORY_BYTES}: **1.5 MiB**. The picture is
 * 2 048 × 128 texels of four bytes with its mipmaps (`far-hills.ts`
 * §`hillsPictureBytes`), 1.33 MiB, and adds no build byte: it is painted
 * with the first realistic frame, never committed.
 *
 * @test-facing held by `far-hills.test.ts` and `realistic-budget.test.ts`
 */
export const REALISTIC_FAR_HILLS_BYTES = 1.5 * MEBIBYTE;

/**
 * The most triangles a frame's ground cover may submit — #4642: **920**,
 * `ground-cover.ts` §`GROUND_COVER_MAX` (460) cards of two triangles each,
 * INSIDE {@link REALISTIC_FRAME_TRIANGLES}.
 *
 * ⚠️ **The figure is what the frame had left, not what the cover would
 * like.** With every other term at its ceiling the fullest frame is 299 064
 * triangles of 300 000 (`realistic-budget.test.ts` §"#3494"), and #4642's
 * scope raises no budget: 936 were left, and a card is what makes 920 of
 * them read as a verge (`ground-cover.ts` §"What is drawn"). A tuft
 * modelled blade by blade would have been a few dozen tufts.
 *
 * @test-facing held by `realistic-budget.test.ts` (the fullest frame with
 * every term) and `ground-cover-belt.test.ts` (what the belt can submit);
 * nothing in the product applies a triangle ceiling at run time
 */
export const REALISTIC_GROUND_COVER_TRIANGLES = 920;

/**
 * The draw calls the ground cover adds to a frame that carries any — #4642:
 * **1**, every card an instance of one quad in one program
 * (`three-renderer.ts` §`GroundCoverBelt`), on the top two rungs only
 * (`quality.ts` §`SCENERY_STOPS_AT`).
 *
 * ⚠️ **It IS one more call on the wooded frame**, which goes from 32 to 33 of
 * {@link REALISTIC_WOODED_DRAW_CALLS}' 35, and on the open stretches of every
 * other ride. **It is none on the frozen village frame**
 * ({@link REALISTIC_VILLAGE_DRAW_CALLS}, at its ceiling): a village's
 * own ground is cleared of scenery (`settlements.ts` §`clearOfSettlements`)
 * and of the cover with it, so a frame inside one carries no piece and the
 * belt is hidden. `browser/realistic-town.browser.spec.ts` holds that frame
 * at the freeze with the cover on.
 *
 * @test-facing held by `ground-cover-belt.test.ts`, which counts the meshes
 * the belt adds to a scene; nothing in the product applies a draw-call
 * ceiling at run time
 */
export const REALISTIC_GROUND_COVER_DRAW_CALLS = 1;

/**
 * What the ground cover's picture may hold on the GPU — #4642's own ceiling,
 * inside {@link REALISTIC_TEXTURE_MEMORY_BYTES}: **1 MiB**. The picture
 * spends two thirds of it — 512 × 256 texels, four bytes each, with its
 * mipmaps (`ground-cover.ts` §`coverAtlasBytes`) — and adds no build byte: it
 * is painted when a view builds its realistic world, never committed.
 *
 * @test-facing held by `ground-cover.test.ts` and `realistic-budget.test.ts`;
 * the renderer spends it only on the realistic path
 */
export const REALISTIC_GROUND_COVER_BYTES = MEBIBYTE;

/**
 * The most triangles a frame's moving cars may submit — #3283: **1 344**,
 * `moving-cars.ts` §`MOVING_CARS_MAX` (3) cars, each the heaviest body with
 * its four wheels (the hatchback's 336 and 4 × 28 = 448).
 *
 * ⚠️ **INSIDE {@link REALISTIC_PARKED_CAR_TRIANGLES}, not beside it.** The
 * parked cars' belt draws the moving cars in its own mesh and its one call
 * ({@link REALISTIC_PARKED_CAR_DRAW_CALLS}), and each moving car takes one of
 * `parked-cars.ts` §`PARKED_CARS_NEAR_MAX`'s places with its wheels and one
 * of §`PARKED_CARS_MAX`'s: the nearest parked cars give theirs up. So the
 * belt's worst frame is the one #3278 priced, `realistic-budget.test.ts`'s
 * worst-frame sum holds it unchanged, and no ceiling above was raised. No
 * file: the bodies are the committed `realistic-assets.ts`
 * §`REALISTIC_DELIVERY_CAR`, so the set's bytes do not change. The tablet's
 * reading on a town street is the owner's (#733).
 *
 * @test-facing held by `parked-car-belt.test.ts` (the belt as built, priced
 * off the committed file) and `realistic-budget.test.ts` (inside the parked
 * cars' term)
 */
export const REALISTIC_MOVING_CAR_TRIANGLES = 1_344;

/**
 * The most triangles a frame's road signs may submit — #3279: **576**, the
 * belt's room (`road-signs.ts` §`SIGNS_PER_FRAME`, 32) at one sign's
 * triangles as `three-renderer.ts` §`roadSignGeometry` builds it, 18: a
 * post's four sides, a plate's face and back, and three numerals.
 *
 * A sign is in the roadside class — a lamp post, a barrier, a sign — and is
 * held to its {@link REALISTIC_TRIANGLES} `roadside` figure of 240 a model,
 * which at 18 it is far inside. It carries no model file: its picture is one
 * 512 px atlas (`realistic-assets.ts` §`REALISTIC_SIGN_ATLAS`, 19 885 bytes
 * committed).
 *
 * ⚠️ **Not a raise of any ceiling.** The frame's
 * {@link REALISTIC_FRAME_TRIANGLES} is unchanged, and
 * `realistic-budget.test.ts` adds this term to the fullest frame the caps
 * allow, parked cars and all (279 260 of 300 000 before it). The belt is ONE
 * draw call, hidden on a frame with no sign in reach: the frozen village
 * frame and the Delivery and lap-race villages ride a level road whose bends
 * are hundreds of metres round (`demo/synthetic-road.ts` §`villageRoute`),
 * so they carry none and {@link REALISTIC_VILLAGE_DRAW_CALLS} does not move;
 * the wooded frame's road has none in reach either.
 *
 * @test-facing held by `realistic-budget.test.ts`, which prices the belt's
 * room at the geometry the renderer builds; the product builds the belt and
 * does not read this number
 */
export const REALISTIC_ROAD_SIGN_TRIANGLES = 576;

/**
 * The most triangles a frame's traffic lights may submit — #4365: **3 328**,
 * the belt's room (`traffic-lights.ts` §`TRAFFIC_LIGHTS_PER_FRAME`, 16) at one
 * light's triangles as `three-renderer.ts` §`signalPostGeometry` builds it,
 * 208: an eight-sided pole on its base, two brackets, a backplate, a housing,
 * three round lenses and a visor over each.
 *
 * It was 448, at 28 a light, until the owner rode it on 2026-12-14 and asked
 * for a light that looks like one: a square post with three flat squares on
 * it did not. The 180 more a light are the round pole and base (46), the
 * brackets (16), the backplate (18), the round lenses (30) and the visors
 * (72), less the housing's hidden back (2).
 *
 * A light is in the roadside class — a lamp post, a barrier, a sign — and is
 * held to its {@link REALISTIC_TRIANGLES} `roadside` figure of 240 a model,
 * which at 208 it is inside. It carries no file and no texture: its paint
 * is in its vertex colours. Still one instanced draw call
 * ({@link REALISTIC_TRAFFIC_LIGHT_DRAW_CALLS}), so the 2 880 more a full
 * belt submits cost a frame vertices and no state change.
 *
 * ⚠️ **Not a raise of any ceiling.** The frame's
 * {@link REALISTIC_FRAME_TRIANGLES} is unchanged, and
 * `realistic-budget.test.ts` adds this term to the fullest frame the caps
 * allow, every other term with it. An optional belt (`quality.ts`
 * §`SCENERY_STOPS_AT`): rung 3 sheds it with the parked cars.
 *
 * @test-facing held by `realistic-budget.test.ts`, which prices the belt's
 * room at the geometry the renderer builds; the product builds the belt and
 * does not read this number
 */
export const REALISTIC_TRAFFIC_LIGHT_TRIANGLES = 3_328;

/**
 * The draw calls a frame's traffic lights may add — #4365: **1**, one
 * instanced mesh however many lights (`three-renderer.ts`
 * §`SignalPostBelt`), and none on a frame that carries no light.
 *
 * ⚠️ **Not a call on any frozen frame.** A light stands only where the map
 * has a signal (`traffic-lights.ts`), so the procedural village, the wooded
 * frame and the Delivery and lap-race villages, which read no map, never
 * hand the belt a light: since #4779 it is built there, hidden, as the
 * parked cars' is, and a hidden mesh is no call. So
 * {@link REALISTIC_VILLAGE_DRAW_CALLS} and
 * {@link REALISTIC_WOODED_DRAW_CALLS} do not move. The call is spent on
 * mapped land, which no frozen ceiling holds, as the parked cars' is
 * ({@link REALISTIC_PARKED_CAR_DRAW_CALLS}).
 *
 * @test-facing held by `traffic-lights-belt.test.ts`, which counts the meshes
 * the belt adds to a scene; nothing in the product applies a draw-call
 * ceiling at run time
 */
export const REALISTIC_TRAFFIC_LIGHT_DRAW_CALLS = 1;

/**
 * The most triangles a frame's village streets may add — #1535's pavements,
 * #1564's paths to the front doors and #1536's street furniture: **34 304**
 * in the realistic world since the owner's ruling of 2026-11-05 on #1274
 * (33 664 before it, since #1274's lamp), and 25 024 in the stylised one.
 *
 * | | triangles |
 * |---|--:|
 * | Pavements: two villages in view at most, each at `streets.ts` §`PAVEMENT_TRIANGLES_PER_VILLAGE` | 2 × 1 184 = 2 368 |
 * | Front paths: the same two villages, each at `streets.ts` §`DOOR_PATH_TRIANGLES_PER_VILLAGE` | 2 × 960 = 1 920 |
 * | Furniture: `three-renderer.ts` §`FURNITURE_CAPACITY` of each kind, each at its shape's triangles (the realistic lamp post 223, bollard 64, bench 108, bin 64) | 64 × 459 = 29 376 |
 * | Litter, the realistic world's only: `litter.ts` §`LITTER_CAPACITY` pieces, each at the heavier model's triangles (the tyre's 64; the bag is 60) | 10 × 64 = 640 |
 *
 * ⚠️ **The litter is in the painted mesh** with the bins and the lamp posts
 * it lies beside (`three-renderer.ts` §`FurnitureBelt`), and only on a frame
 * that draws them, so the street's calls did not move; its **640** is the
 * realistic world's alone and is counted inside
 * {@link REALISTIC_FRAME_TRIANGLES} as the lamps' 8 640 is.
 *
 * ⚠️ **#1274 made the realistic lamp post Poly Haven's `street_lamp_01`**,
 * 223 triangles where the stylised post is 88, so the two worlds' streets
 * are no longer the same triangles, and a reviewer who remembers 25 024
 * "in either world" is reading the old file. The stylised street is still
 * 25 024 (64 × 324 of furniture). The realistic world's **8 640** over it,
 * 64 lamps at 135 more each, is the realistic world's alone, and
 * `realistic-budget.test.ts` counts it INSIDE {@link REALISTIC_FRAME_TRIANGLES}
 * by that constant's own rule, below. The lamp is merged into the painted
 * mesh with the bollards and bins (`three-renderer.ts` §`FurnitureBelt`), so
 * the street's calls did not move.
 *
 * The furniture's row is the CAPACITY, a hard bound the belt cannot pass; a
 * village at its fullest has 16 lamp posts, 8 bollards, 2 benches and 2 bins
 * (2 264), and only what is within `streets.ts` §`FURNITURE_DRAW_METRES` of
 * the camera is drawn at all.
 *
 * Since #1637 a city centre's street is laid in pieces instead
 * (`streets.ts` §`CITY_PAVEMENT_TRIANGLES_PER_PIECE`, 584 each), six at most
 * in a frame: 3 504, inside the two rows above. Not raised.
 *
 * ⚠️ **#4668's looks are inside the furniture's row, and it did not move**
 * (`streets.ts` §`FurnitureLook`): a look is a second shape for a piece of a
 * kind, counted in that kind's capacity, and none is more triangles than the
 * figure its kind has above — the street seat 108 for a bench's 108, the
 * metal can 56 and the bike rack 56 for a bin's 64, the blank sign 60 and the
 * marker post 24 for a bollard's 64, the park's lamp 208 for a lamp post's
 * 223 (`realistic-roadside.test.ts` §"the street furniture's looks"). All are
 * in the painted mesh, so the street's calls did not move either.
 *
 * ⚠️ **Outside {@link REALISTIC_FRAME_TRIANGLES}, by that constant's own
 * rule, all but the lamps' 8 640 and the litter's 640**: what a street is in BOTH worlds — the
 * stylised street's 25 024 — does not change with the world, as the
 * corridor, the terrain and the water do not. It adds
 * no texture: the pavement's 512 px paving pair (0.5 MiB estimated) is
 * #1535's, counted with the rest of the set, the front paths wear the same
 * paving in the pavements' own draw call, and the bench wears `planks`,
 * already loaded for the barns.
 *
 * @test-facing held by `realistic-renderer.test.ts` §"the street furniture",
 * which counts the belt's own meshes, and by `streets.test.ts` §"a path to
 * each front door"
 */
export const REALISTIC_STREET_TRIANGLES = 34_304;

/**
 * The most triangles a frame's holiday decorations may add — #1624:
 * **12 000**, in either world, in ONE draw call (`three-renderer.ts`
 * §`DecorationBelt`).
 *
 * | | anchors |
 * |---|--:|
 * | Lamp posts: a village at its fullest (`streets.ts` §`furnish`) | 16 |
 * | Doorsteps: every plot but the two at its crossroads built, less the church (`settlements.ts` §`everyVillagePlot`) | 19 |
 * | Eaves: one over each of those doors | 19 |
 * | The green: two either side of the crossroads' mouth, on both sides | 4 |
 * | A village | 58 |
 * | Two villages in reach at most (`streets.ts` §`PAVEMENT_TRIANGLES_PER_VILLAGE`'s reason) | 116 |
 *
 * At most one item an anchor (`decorations.ts` §`decorationsFor`), so the
 * frame's worst is 116 items; 12 000 is about a hundred triangles each — eight
 * boxes — rounded up. ⚠️ **A hard bound, not an estimate**: the belt places
 * no item that would take it past this, whatever #1625 to #1627 register, so
 * an item set that would not fit shows up as items missing at the far end of
 * the frame's villages, and `decorations.test.ts` holds the product's own
 * table to fitting whole.
 *
 * ⚠️ **INSIDE {@link REALISTIC_FRAME_TRIANGLES}**, unlike the streets: the
 * items are the same triangles in both worlds, which by that constant's own
 * rule would leave them out, but they are new triangles on frames that
 * already carry the village's buildings, so `realistic-budget.test.ts` adds
 * this to the worst frame the caps allow and holds the sum. No texture and
 * no file: every item is boxes from numbers, coloured by vertex, so the
 * realistic set's bytes do not change (ruling (c), 2026-10-24).
 *
 * The belt spends it (`three-renderer.ts` §`decorationGeometry`);
 * `realistic-budget.test.ts` holds it inside the frame, and
 * `realistic-town.browser.spec.ts` reads the belt's triangles off its mesh on the
 * owner's page against it.
 */
export const REALISTIC_DECORATION_TRIANGLES = 12_000;

/**
 * The course dressing's share of {@link REALISTIC_DECORATION_TRIANGLES} —
 * #2389 (`course-dressing.ts`): **3 000**. It is drawn inside the decoration
 * belt's ONE call (`three-renderer.ts` §`decorationGeometry`), so it adds no
 * draw call to any frame that already counts that belt — the village frames'
 * ceilings ({@link REALISTIC_VILLAGE_DRAW_CALLS},
 * {@link DELIVERY_VILLAGE_DRAW_CALLS}) are measured on Halloween with it
 * drawn — and no triangle to the frame's sum: the belt spends
 * {@link REALISTIC_DECORATION_TRIANGLES} whole, holiday and dressing together.
 *
 * A frame carries at most `course-dressing.ts` §`DRESSING_PER_FRAME` (48)
 * pieces and the heaviest, an arch, is 60 triangles: 2 880, rounded up. ⚠️
 * **A hard bound, not an estimate**: the belt places no piece that would take
 * it past this. Out of {@link REALISTIC_WINTER_LIGHTS_TRIANGLES}' 4 000 of
 * headroom, which #1627's village-square trees take 544 of, so the heaviest
 * holiday and the heaviest dressing fit the belt together and neither crowds
 * the other out (`decoration-belt.test.ts` §"#2389").
 */
export const COURSE_DRESSING_TRIANGLES = 3_000;

/**
 * The winter lights' share of {@link REALISTIC_DECORATION_TRIANGLES} — #1626:
 * **8 000**. Every lamp post wound (96 triangles), every eave strung (72) and
 * every house and shop door wreathed (92) in TWO villages in reach — the most
 * the belt draws at once — measured on the fixtures at 3 844 a village at
 * most (7 264 for the corner fixture's pair), rounded up. The rest, **4 000**,
 * is headroom left for #1627's village-square tree, which shows in the same
 * holiday and the same call: it takes 272 triangles a village, one tree each,
 * so 544 for the pair (`decoration-belt.test.ts` §"#1627").
 *
 * @test-facing held by `decoration-belt.test.ts` §"#1626", which sums the
 * winter set at its heaviest on the densest fixture against it; the belt
 * spends {@link REALISTIC_DECORATION_TRIANGLES} whole
 */
export const REALISTIC_WINTER_LIGHTS_TRIANGLES = 8_000;

/**
 * The most triangles the people may add to a realistic frame — #1541:
 * **32 000**, everybody `people.ts` lets into view, in one draw call. Until
 * #5034 sixteen bodies of 2 000 at most, and a flat figure of two triangles
 * for each one beyond; since then everybody at one of three levels of
 * detail or between two, each level given only where the frame has room for it
 * (`people-levels.ts` §`PEOPLE_ROOM_TRIANGLES`, which is this figure).
 *
 * ⚠️ **Outside {@link REALISTIC_FRAME_TRIANGLES}, and NOT by that
 * constant's own rule**: people are drawn in the realistic world only. It is
 * the owner's ruling of 2026-10-24 — "build now, before #1553's tablet room
 * row, within this issue's stated budget" — and validation 0002 Part AJ is
 * the tablet's measurement of whether the frame has room for it. If it has
 * not, `quality.ts` §`QualitySettings.people` goes to 0 on the top rung until
 * it has. Their three tables are 1 MiB at most together, made
 * at load and in no committed file (`people-body.ts`
 * §`PERSON_ANIMATION_MAX_BYTES`), and `realistic-budget.test.ts` adds it to
 * the texture estimate beside their committed atlas.
 *
 * @test-facing held by `people-body.test.ts`, which reads the committed
 * model's bodies inside it, and by `game.browser.spec.ts` §"#1541"
 */
export const REALISTIC_PEOPLE_TRIANGLES = 32_000;

/**
 * The most triangles the scenery cyclists may add to a realistic frame —
 * #2722: **25 000**, for `scenery-cyclists.ts` §`SCENERY_CYCLISTS_MAX` (3) of
 * them, each the people's cut body (`people-body.ts` §`PERSON_MAX_TRIANGLES`,
 * 2 000 at most) on the road bike's `mid` level with a helmet: 8 056
 * a cyclist on the bicycle before #5037, counted at the WebGL entry points in
 * the pinned Chromium on 2026-11-16, so 24 168 for three, and 6 078 counted
 * the same way on 2026-12-28, so 18 234. They are instances of meshes the realistic world has —
 * the people's bodies and the other riders' bicycles — so beside people and
 * another rider they add triangles and no draw call, and beside a rider alone
 * the two calls of that level of bicycle.
 *
 * ⚠️ **Outside {@link REALISTIC_FRAME_TRIANGLES}, as the people are**, and
 * drawn only where the people are: on the top realistic rung (`quality.ts`
 * §`QualitySettings.people`), the owner's ruling of 2026-11-16, and never
 * in a Delivery round, so the Delivery village frame
 * {@link DELIVERY_VILLAGE_FRAME_TRIANGLES} holds does not carry them.
 *
 * @test-facing held by `game.browser.spec.ts` §"#2722", which counts what a
 * frame with cyclists in view adds over the same frame with none
 */
export const REALISTIC_SCENERY_CYCLIST_TRIANGLES = 25_000;

/**
 * The most triangles the start and finish gantries may add to a frame:
 * **4 400** since #1274 — #679's ceiling was **1 000**, against the 1 350 its
 * research found spare in the worst frame before #617 freed more. Spent only within
 * `gantry.ts` §`LINE_DRAW_AHEAD_METRES` of a line, and nothing anywhere else.
 * The sum is priced as two gantries and a board — both gates of a route
 * shorter than the reach, and a board before a line, though no one route
 * has both (below) — which `realistic-budget.test.ts` counts from
 * `gantry.ts`' own boxes: 858;
 * and since #966 the wordmark's board on the start gate, 36 triangles
 * (`logo-board.ts`' three boxes), counted twice for a loop shorter than the
 * reach: **930**, still inside the 1 000. ⚠️ **930 is an upper bound, and no
 * route's frame holds all of it** (#976): the board before a line stands only
 * on a route over a distance unit and `BOARD_CLEAR_OF_START_METRES` long
 * (`gantry.ts` §`lineStands`), and both gates are in reach only on one under
 * `LINE_DRAW_AHEAD_METRES` + `LINE_DRAW_BEHIND_METRES` (405 m). Each term is
 * reachable on its own, so the sum bounds every frame. ⚠️ **#978 put a board
 * on the finish gate too, and 930 did NOT move**: the two boards it prices
 * cover a short loop's two placings and, since #978, a short point-to-point
 * route's start and finish. A billboard's board spends a STRUCTURE's slot
 * (`scene.ts`), not this ceiling.
 *
 * ## ⚠️ Raised by #1274, and the draw calls were not
 *
 * Since #1274 a realistic barrier piece is Poly Haven's
 * `concrete_road_barrier`, 48 triangles, where it was a 12-triangle box. The
 * owner's ruling of 2026-11-04 holds every draw-call ceiling where it is, so
 * the gantry is still the two calls #679 measured: its one instanced mesh
 * carries the box AND the barrier, and the vertex shader folds away the shape
 * an instance is not (`three-renderer.ts` §`GantryBelt`). Every instance
 * therefore submits both, 60 triangles, legs and beam and board post as much
 * as a barrier:
 *
 * | The bound: two gantries and a board, two wordmark boards | triangles |
 * |---|--:|
 * | Before: 71 boxes at 12, three banners at 2, two boards' 36 | 930 |
 * | After: 71 instances at 12 + 48, three banners at 2, two boards' 36 | **4 338** |
 *
 * — 3 408 more, every one of them inside {@link REALISTIC_FRAME_TRIANGLES},
 * which was not raised: `realistic-budget.test.ts` sums the frame with them.
 * Held a gantry's width over 4 338, as #679 held 1 000 over 930. Two meshes
 * a frame where it is a separate barrier mesh's three would have cost 1 104
 * fewer triangles and a call; the calls are the ruling's.
 *
 * ⚠️ **62 triangles of headroom.** When a new gantry box or a re-cut barrier
 * turns the test red, do not raise this number: move the new part to a third
 * mesh, or cut the barrier lighter, as the trade above weighs.
 *
 * @test-facing held by `realistic-budget.test.ts`, and by
 * `game.browser.spec.ts` §"#679", which counts what a gantry submits at the
 * WebGL entry points
 */
export const REALISTIC_GANTRY_TRIANGLES = 4_400;

/**
 * The most boxes a frame's guard rails may be built from — #3284
 * (`roadside-safety.ts` §`guardRailParts`): **256**, nearest the rider first.
 * A 200 m run of rail at its posts' 4 m and its beam's longest 12 m pieces is
 * about a hundred boxes, so this holds a run each side out to the posts'
 * reach. A bound on the instance buffer as well as the triangles:
 * `three-renderer.ts` §`BridgeBelt` gives the overpass box this many more
 * instances.
 */
export const REALISTIC_GUARD_RAIL_BOXES = 256;

/**
 * The most triangles the guard rails may add to a frame — #3284: **3 072**,
 * {@link REALISTIC_GUARD_RAIL_BOXES} boxes of twelve.
 *
 * ⚠️ **Inside {@link REALISTIC_FRAME_TRIANGLES}, which did not move**:
 * `realistic-budget.test.ts` adds this row to the fullest frame the caps allow
 * (#3278's sum: every structure at its ceiling, a room's remote riders, a
 * full park belt, a holiday's decorations and a street of parked cars) and
 * holds the total under the frame. The marker posts are `post` scenery items,
 * inside the rung's scenery cap, so they take no row of their own.
 * ⚠️ **No draw call of its own**: the boxes are instances of the overpass box
 * `three-renderer.ts` §`BridgeBelt` already draws, in the realistic world
 * only. Like an overpass, they cost that box's call on a frame with one in
 * view and none on any other — which is why the stylised world, whose
 * scenery-free frame is held to exactly {@link STYLISED_SCENE_DRAW_CALLS},
 * draws none.
 *
 * @test-facing held by `realistic-budget.test.ts`
 */
export const REALISTIC_GUARD_RAIL_TRIANGLES = 3_072;

/**
 * The most GPU texture memory the realistic set may hold, estimated: **160 MiB**,
 * under half the 355 MiB all-on estimate #457 drew on the tablet.
 *
 * ⚠️ **An estimate, and labelled one** — the same estimate #457 published:
 * width × height × bytes a texel, a third again for mipmaps, the HDR at
 * half-float. A driver may pad, compress or evict; nothing in a browser reports
 * what it actually did. {@link estimatedTextureBytes} is the arithmetic.
 *
 * ## ⚠️ Since #618 the estimate assumes the TABLET'S COMPRESSED FORMATS
 *
 * Every realistic texture but the sky is KTX2 since #618 (ADR 0026 D-8's
 * 2026-09-27 amendment), and the estimate prices each as the owner's Pixel
 * Tablet is handed it — {@link DEVICE_BYTES_PER_TEXEL}: a Basis ETC1S colour
 * map as **ETC2 RGB, half a byte a texel**, one with alpha as **ETC2 RGBA, a
 * byte**, and a UASTC normal map as **ASTC 4×4, a byte**; the HDR sky still at
 * half-float, eight bytes, with its prefiltered environment. A reviewer who
 * remembers every texture at four bytes — RGBA8, which three decoded every
 * JPEG and PNG to — is reading the old file: that estimate was **136 MiB** for
 * the same set and `realistic-budget.test.ts` still computes it, as the
 * "before" the compressed one is held under. A device with neither ASTC nor
 * ETC (a desktop, say) is handed BC7, a byte a texel, or at worst RGBA8; this
 * figure is the tablet's, because the tablet is the device the budget is for.
 *
 * The 160 MiB ceiling itself did not move: #618 lowers what the set asks for,
 * and the ceiling on what it may ask for is a D-6 decision this change does
 * not take.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export const REALISTIC_TEXTURE_MEMORY_BYTES = 160 * MEBIBYTE;

/**
 * What the owner's tablet is handed per texel, by Basis Universal encoding —
 * #618: what three's `KTX2Loader` transcodes each to where the device offers
 * both ASTC and ETC, which the Pixel Tablet's Mali-G710 does.
 *
 * - `etc1s` — ETC1S colour, transcoded to **ETC2 RGB**: 8 bytes a 4×4 block;
 * - `etc1s-alpha` — ETC1S with alpha, to **ETC2 RGBA** (EAC alpha): 16 bytes a block;
 * - `uastc` — UASTC, to **ASTC 4×4**: 16 bytes a block. (`KTX2Loader` sends
 *   ETC1S to ETC2 rather than ASTC where it has both, by its own priority
 *   table: ETC2 is half the memory and ETC1S is ETC1 underneath.)
 *
 * @test-facing held by `realistic-budget.test.ts`, which prices every
 * committed KTX2 file with it, and by `realistic-textures.test.ts`' reading of
 * what the real loader hands a device that offers ASTC and ETC
 */
export const DEVICE_BYTES_PER_TEXEL = {
  etc1s: 0.5,
  'etc1s-alpha': 1,
  uastc: 1,
} as const;

/**
 * What the road bike's maps may add — #5037, inside
 * {@link REALISTIC_TEXTURE_MEMORY_BYTES} and {@link REALISTIC_BUILD_BYTES}:
 * **7 MiB** of texture memory as the tablet is handed it, and **4 MiB** of
 * build. A ride loads one paint scheme, six maps of 1024²: two ETC1S colour
 * maps at half a byte a texel and four UASTC maps (each mesh's normals, and
 * its shade, roughness and metal) at a byte, each a third again for its
 * mipmaps, which is 6.7 MiB. The build holds all three schemes, nine maps,
 * about 3.0 MiB; the model beside them is 0.8 MiB.
 *
 * ⚠️ **Both rose with #5037, from #624's 2 MiB and 0.5 MiB**: the bicycle
 * before was plain colours and four drawn tiles of 256², and this one is
 * painted. The two ceilings they sit inside did not move.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads the committed
 * bicycle maps back off disk against it; the renderer spends it only on the
 * realistic path
 */
export const REALISTIC_BICYCLE_SURFACES = {
  textureBytes: 7 * MEBIBYTE,
  buildBytes: 4 * MEBIBYTE,
} as const;

/**
 * What dressing the realistic rider may add — #623's own ceiling, inside
 * {@link REALISTIC_TEXTURE_MEMORY_BYTES} and {@link REALISTIC_BUILD_BYTES}:
 * **6 MiB** of texture memory as the tablet is handed it, and **1 MiB** of
 * build over what the rider was before (`buildBefore`, the undressed
 * `rider.glb`). What the three maps spend is 3.3 MiB estimated — a 1024²
 * ETC1S colour map at half a byte a texel and two 1024² UASTC maps at a byte,
 * each a third again for its mipmaps — and the build FALLS: the body is
 * smooth-shaded since #623, which stopped every vertex being split three ways,
 * and that saves more than the three maps cost. `realistic-budget.test.ts`
 * reads both off the committed files and prints them.
 *
 * ⚠️ **No triangles and no draw calls**: the helmet and glasses are paid for
 * inside {@link REALISTIC_TRIANGLES}' `rider`, which the body is decimated to
 * make room for, and they are the one instanced mesh the sphere cap was.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads the committed
 * rider files back off disk against it; the renderer spends it only on the
 * realistic path
 */
export const REALISTIC_RIDER_SURFACES = {
  textureBytes: 6 * MEBIBYTE,
  buildBytes: MEBIBYTE,
  /** The undressed `rider.glb`, bytes, as #623 found it. */
  buildBefore: 1_789_800,
} as const;

/**
 * What a mapped town's three surfaces may add — #1548's own ceiling, inside
 * {@link REALISTIC_TEXTURE_MEMORY_BYTES} and {@link REALISTIC_BUILD_BYTES}:
 * **5 MiB** of texture memory as the tablet is handed it, and **3.5 MiB** of
 * build. What the six maps spend is exactly 5 MiB estimated — ETC1S colour
 * maps at half a byte a texel and UASTC normal maps at a byte, each a third
 * again for its mipmaps, two pairs at 1024² and the plaster's at 1024 × 512 —
 * and 3 587 223 bytes of KTX2 in the build; `realistic-budget.test.ts` reads
 * both off the committed files and prints them.
 *
 * ⚠️ **More texture memory than #1548 budgeted, and that is the owner's
 * ruling's consequence, not an overrun.** #1548's table asked for at most
 * +3 MiB, written for its recommended answer — 512² maps, and no normal map
 * on the flat roof. The owner ruled on #1548 (2026-10-21) to raise the build
 * ceiling rather than shrink them to 512², so they are 1K with normals, and
 * the set's estimate stays far inside the 160 MiB ceiling.
 *
 * ⚠️ **No triangles and no draw calls today**: nothing procedural wears them
 * (`realistic-assets.ts` §`TOWN_STRUCTURE_SURFACES`), so each is a belt with
 * no mesh in it; the mapped buildings that will wear them (#1549) spend
 * their own calls.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads the committed
 * town maps back off disk against it; the renderer spends it only on the
 * realistic path
 */
export const REALISTIC_TOWN_SURFACES = {
  textureBytes: 5 * MEBIBYTE,
  buildBytes: 3.5 * MEBIBYTE,
} as const;

/**
 * What the house models may add — #1585's own ceiling, inside
 * {@link REALISTIC_TEXTURE_MEMORY_BYTES} and {@link REALISTIC_BUILD_BYTES}:
 * **11 MiB** of texture memory as the tablet is handed it, and **3 MiB** of
 * build. The one atlas is 4096² ETC1S, half a byte a texel and a third again
 * for its mipmaps, 10.7 MiB estimated; the thirteen GLBs and the atlas are
 * 2 636 337 bytes. `house-models.test.ts` reads both off the committed files.
 *
 * ⚠️ **One draw call, and triangles from the shared term**: the models are
 * one mesh in one material, counted inside {@link MAPPED_BUILDING_DRAW_CALLS},
 * and their triangles are ranked inside {@link MAPPED_BUILDING_TRIANGLES} with
 * every other structure (the owner's ruling: they pool the 23 040, and need
 * not be decimated to {@link REALISTIC_TRIANGLES}' 640 each).
 *
 * @test-facing held by `house-models.test.ts`, which reads the committed house
 * files back off disk against it, and the atlas is counted in the frame's sum
 * against {@link REALISTIC_TEXTURE_MEMORY_BYTES} by `realistic-budget.test.ts`
 * (#3353); the renderer spends it only on the realistic path
 */
export const REALISTIC_HOUSE_MODEL_SURFACES = {
  textureBytes: 11 * MEBIBYTE,
  buildBytes: 3 * MEBIBYTE,
} as const;

/**
 * What the downtown kit's facade pieces may add — #3334's own ceiling, inside
 * {@link REALISTIC_TEXTURE_MEMORY_BYTES} and {@link REALISTIC_BUILD_BYTES}:
 * **3 MiB** of texture memory as the tablet is handed it, and **1 MiB** of
 * build. The one atlas is 2048² ETC1S, half a byte a texel and a third again
 * for its mipmaps, 2.67 MiB estimated; the GLB and the atlas are 887 010
 * bytes (560 112 and 326 898). `facade-kit.test.ts` reads both off the
 * committed files. It was 1 MiB and 256 KiB for twelve pieces in a 1024²
 * atlas; the look check on PR #3343 asked for the kit to be used properly,
 * after the owner raised {@link REALISTIC_BUILD_BYTES} to 100 MiB (#3339).
 *
 * ADR 0099 D-4: what each piece costs in triangles is `facade-kit.ts`
 * §`KIT_PIECES`, which that test holds to the GLB: 39 pieces, 31 meshes
 * (eight are a mesh again in another skin), 9 407 triangles between them and
 * 2 each as a card. In bytes they share the two files.
 *
 * @test-facing held by `facade-kit.test.ts`, which reads the committed kit
 * back off disk against it, and the atlas is counted in the frame's sum against
 * {@link REALISTIC_TEXTURE_MEMORY_BYTES} by `realistic-budget.test.ts` (#3353);
 * the renderer spends it only on the realistic path
 */
export const REALISTIC_DOWNTOWN_KIT_SURFACES = {
  textureBytes: 3 * MEBIBYTE,
  buildBytes: 1 * MEBIBYTE,
} as const;

/**
 * The most triangles one building wrapped in the downtown kit's facade
 * pieces may be, at the near level — #3334, the maintainer's direction on
 * PR #3343: **3 000**, the house models' price a building (#3273's
 * `REALISTIC_BUILDING_MODEL_TRIANGLES`, which is not on `main` as this is
 * written; the two are one number, and this is to be written as that one once
 * it is). It was {@link REALISTIC_TRIANGLES}' `structure`, 640, under which
 * most of a wrap's bays were flat cards and the wrap read worse than the
 * painted extrusion it replaced.
 *
 * `footprint-buildings.ts` hands it to `facade-kit.ts` §`wrapFootprint`,
 * which spends it on the street front first.
 */
export const REALISTIC_KIT_WRAP_TRIANGLES = 3_000;

/**
 * The most buildings drawn as wraps at once — #3334: **6**, the nearest
 * wrapped plans of the walk (`mapped-buildings.ts` §`selectMappedBuildings`);
 * every wrapped plan past them is its extrusion, as a far one is.
 *
 * ⚠️ **It is what keeps the worst frame where it was.** A wrap is some thirty
 * times its extrusion's triangles, and with no cap a street of them took the
 * whole of {@link MAPPED_BUILDING_TRIANGLES} for seven buildings and left the
 * other twenty-nine undrawn.
 */
export const MAPPED_KIT_NEAR_MAX = 6;

/**
 * How far the rider rides before the belt asks again which plans are wraps —
 * #3334, PR #3343's review: **10 m**. A refill is a chunk's
 * ({@link MAPPED_CHUNK_METRES}, 100 m), and six wraps are some 22 m of street
 * a side, so chosen once a chunk they were behind the rider for most of it.
 * The question is cheap (one pass over the plans, and the selection where the
 * six candidates are other plans, or where the last refill drew fewer than
 * six, #3356); the belt is refilled only where the wraps it would draw are
 * other plans (`three-renderer.ts` §`MappedBuildingBelt.needsRefill`,
 * §`wrapsWouldChange`). Measured a metre a frame: 38 refills between chunks
 * in 700 m of the terrace fixture, 41 in 1 200 m of the city streetscape, 6 in
 * 700 m of the street of house models.
 *
 * ⚠️ **So on a street of wraps the belt refills every 18 to 29 m on average,
 * and at the most every 10 m, where it refilled every 100 m.** A refill
 * writes every mapped building in the frame. What that costs a tablet's frame
 * is not measured: it is part of the frame check owed on #3334.
 */
export const MAPPED_KIT_STRIDE_METRES = 10;

/**
 * How far up the road from the rider the point is that the wraps are nearest
 * — #3334: **14 m**. With three wraps a side, about 22 m of street, the wraps
 * then reach from about 3 m to 25 m ahead as they are chosen and from 7 m
 * behind to 15 m ahead {@link MAPPED_KIT_STRIDE_METRES} later: beside the
 * rider and ahead, where the camera looks. A building becomes a wrap about
 * 25 m ahead, which is seen; six wraps cannot reach further.
 */
export const MAPPED_KIT_FOCUS_AHEAD_METRES = 14;

/**
 * The most triangles the wraps drawn at once may be between them — #3334:
 * **18 000**, {@link MAPPED_KIT_NEAR_MAX} at {@link REALISTIC_KIT_WRAP_TRIANGLES}.
 * They come out of {@link MAPPED_BUILDING_TRIANGLES}' 23 040, which is NOT
 * raised: at least 5 040 are left for the frame's other mapped buildings and
 * the procedural structures ranked with them, where a street of extrusions
 * spends about 2 800 on all thirty-six.
 *
 * **The worst frame**: the structure term is 23 040 triangles with the kit as
 * without it, of which wraps are never more than 18 000, in one draw call
 * inside {@link MAPPED_BUILDING_DRAW_CALLS}. And never at a building's cost:
 * `mapped-buildings.ts` §`selectMappedBuildings` draws one wrap fewer until
 * the frame has every building, and every procedural structure, it has with
 * no wrap. What the wraps do take is the field boundaries': on the terrace
 * fixture at 1 250 m a refill is 2 842 mapped triangles without the kit and
 * 19 334 with it (six wraps, 16 822, and their paved aprons), and leaves
 * walls, hedges and fences 5 structures where it left 31; with 8 billboards
 * and 6 procedural structures in the frame, four wraps (11 160) and all 36
 * buildings and 6 structures still. `mapped-kit-belt.test.ts` holds the
 * arithmetic, the selection and each of those figures. What it does to a
 * tablet's frame is not measured: the frame check is owed (#3334).
 *
 * @test-facing the wraps' share of the worst frame, stated: it is the product of
 * the two constants the product does read, and `mapped-kit-belt.test.ts` holds
 * every refill's wraps to it
 */
export const MAPPED_KIT_TRIANGLES = MAPPED_KIT_NEAR_MAX * REALISTIC_KIT_WRAP_TRIANGLES;

/**
 * What the realistic riders' bike-shaped shadow may hold on the GPU — #626's
 * own ceiling, inside {@link REALISTIC_TEXTURE_MEMORY_BYTES}: **128 KiB**. Two
 * silhouettes spend all of it since #4877, the day's and dusk's, 64 KiB each —
 * 256 × 128 texels, two bytes each, no mipmaps (`rider-silhouette.ts`
 * §`SILHOUETTE_TEXTURE_BYTES`) — and add no build byte: both are made from the
 * rider when a view builds its realistic world, never committed.
 *
 * ⚠️ **No triangles in the frame and no draw call**: two triangles a rider in
 * the one instanced draw the round blob was, which the realistic world no
 * longer draws.
 *
 * @test-facing held by `rider-silhouette.test.ts` and
 * `realistic-budget.test.ts`; the renderer spends it only on the realistic path
 */
export const REALISTIC_RIDER_SILHOUETTE_BYTES = 128 * 1024;

/**
 * What the window of shade worked out on the device may hold on the GPU —
 * #4682's own ceiling, inside {@link REALISTIC_TEXTURE_MEMORY_BYTES} (ADR 0117
 * D-5.5): **4 MiB**. The window spends 3.75 MiB — three targets of 512² and
 * three of 256², four bytes a texel, no mipmaps and no depth buffer
 * (`shade-window.ts` §`shadeWindowBytes`) — and adds no build byte: it is
 * drawn while the ride runs, never committed.
 *
 * ⚠️ **No triangles in the frame and no draw call in the world's**: the
 * ground, the road and the paths read it in the programs they already run. A
 * bake's own passes are three calls at most, on eight frames in every 24 m
 * (`three-renderer.ts` §`ShadeWindow`).
 *
 * @test-facing held by `shade-window.test.ts` and `realistic-budget.test.ts`;
 * the renderer spends it only on the realistic path, on a rung that draws the
 * shade
 */
export const REALISTIC_SHADE_WINDOW_BYTES = 4 * MEBIBYTE;

/**
 * The most bytes the realistic set may add to the build — and so to the APK,
 * where `capacitor.config.ts` copies all of `dist` (ADR 0026 D-7): **40 MiB**.
 *
 * Nobody measured what an APK this size costs a rider to install; the figure is
 * a ceiling on growth rather than a target, and the pull request that lands the
 * set states the number it actually adds.
 *
 * ⚠️ **Since #618 it counts the transcoder too** — `basis_transcoder.js` and
 * `.wasm`, 584 862 bytes, copied into `dist/realistic/basis/` out of `three` by
 * `tools/basis/transcoder-plugin.ts` — because they are in the build only for
 * the realistic world. `realistic-budget.test.ts` adds them.
 *
 * ## Raised to 43 MiB for the mapped towns — #1548
 *
 * **Old ceiling 40 MiB (41 943 040 bytes), new 43 MiB (45 088 768).** The
 * owner ruled on #1548 (2026-10-21) to raise it for the render, concrete and
 * flat-roof materials rather than shrink them to 512². Measured on the
 * committed files: the realistic set with its transcoder was 41 144 981
 * bytes, 798 059 under the old ceiling; the six maps add **3 587 223**
 * ({@link REALISTIC_TOWN_SURFACES}), so it is **44 732 204**, 356 564 under
 * the new one. 43 MiB is the smallest whole figure the set fits under, so the
 * next addition is again a decision rather than a margin.
 *
 * What that does to a download: the **APK** carries the same 3 587 223 bytes
 * more, since every file in `dist` ships in it (ADR 0026 D-7). The KTX2
 * payloads are BasisLZ and Zstandard already, so the APK's own zip is not
 * expected to win much back — expected, not measured: no APK was built for
 * #1548. A **browser's first download** of
 * the app does not move: the realistic files are outside the service worker's
 * precache by their location (`realistic-assets.ts` §`REALISTIC_DIRECTORY`),
 * and are fetched only when a rider picks the realistic world, which then
 * fetches the 3.4 MiB more.
 *
 * ## Raised to 46 MiB for the house models — #1585
 *
 * **Old ceiling 43 MiB (45 088 768 bytes), new 46 MiB (48 234 496).** The
 * owner ruled on #1585 (2026-10-22) that it may rise by up to about 5 MB for
 * the house models' atlas. Measured on the committed files: the realistic set
 * with its transcoder was 44 944 660 bytes, 144 108 under the old ceiling;
 * the thirteen house models' GLBs and their one atlas add **2 636 337**
 * ({@link REALISTIC_HOUSE_MODEL_SURFACES}), so it is **47 580 997**, 653 499
 * under the new one — a rise of 3 MiB, inside the 5 MB the ruling allows.
 * As for #1548, the APK carries the same bytes more, and a browser's first
 * download does not move: the files are outside the precache.
 *
 * ## Raised to 47 MiB for the people's models — the owner's request of 2026-11-18
 *
 * **Old ceiling 46 MiB (48 234 496 bytes), new 47 MiB (49 283 072).**
 * **Confirmed by the owner on 2026-11-26** (#3337, below). It began as
 * the pull request's own rise, which waited on that confirmation: asked for "a real model for the pedestrian", the owner
 * named no figure. Measured on the committed files: the set with its
 * transcoder was 48 157 070 bytes, 77 426 under the old ceiling; the people's
 * model and atlas (`realistic-assets.ts` §`REALISTIC_PEOPLE`) add **391 045**
 * (242 536 and 148 509), so it is **48 548 115**, 734 957 under the new one.
 * Since PR #2844's polish they are 243 932 and 126 304 — **370 236**, 20 809
 * fewer: an atlas with no dye in its trousers and no outline round a garment's
 * pieces is a smaller one — so the set is 48 527 306, 755 766 under.
 * The model shipped without normals and the atlas at 1024 px, which is as
 * small as three dressed people were made; the APK carries the same bytes
 * more, and a browser's first download does not move.
 *
 * ## Twelve Rocketbox people, inside the 100 MiB below — #5034
 *
 * `people.bin` (930 364), its three pictures (709 196, 774 362 and
 * 1 314 052) and the scenery cyclist's own two files (93 484 and 46 582) are
 * **3 868 040** bytes where the three people's two were 370 236: 3 497 804
 * more. The set with its transcoder is **60 936 269**, 43 921 331 under. The
 * APK carries the same bytes more, and a browser's first download does not
 * move: the files are outside the precache.
 *
 * ## The female rider, inside the same 47 MiB — #2839
 *
 * #2839 (the owner's request of 2026-11-18) asks for a second rider body
 * through the pipeline and for its download cost to be stated; this is the
 * statement. Its branch raised this ceiling from 46 MiB to 47 MiB on its own,
 * from the same 48 157 070 bytes as the people's models above, and the two
 * rises met at the same figure. Measured on the committed files: the female
 * rider's one file (`realistic-assets.ts` §`REALISTIC_RIDER_FEMALE`) adds
 * **427 668** and the closed hands 404 more in `rider.glb`, and with
 * everything else since, the set with its transcoder is **49 051 685**,
 * 231 387 under 47 MiB. She ships NO maps of her own — she wears the rider's
 * three — which is what keeps the cost to one GLB rather than 1.5 MB.
 *
 * The ceiling itself was the owner's to rule on, as each rise above was, and
 * the issue asked for the body and its stated cost, not for a figure; the
 * owner confirmed the 47 MiB on 2026-11-26 and then raised it (below). As before, the APK carries the same bytes
 * more, and a browser's first download does not move: the file is outside
 * the precache, and a ride fetches it only when it draws a female rider.
 *
 * ## Raised to 100 MiB for real model files — #3337, the owner's ruling of 2026-11-26
 *
 * **Old ceiling 47 MiB (49 283 072 bytes), new 100 MiB (104 857 600).** The
 * owner ruled on #3337 (2026-11-26) to raise it to make room for real model
 * files — buildings, cars, scenery — under epic #3249, and in the same ruling
 * **confirmed the 46 to 47 MiB rise** above (the people's models and the
 * female rider), which had waited on that. This change adds nothing to the
 * build: it moved the ceiling and no file, so the set was still the
 * 49 051 685 bytes the female rider's section measured, and 55 805 915 under
 * the new ceiling, until #1293 (below) took 10 616 301 of them away.
 *
 * What that does to a download: **every megabyte the set grows by ships in the
 * APK and in the Play download**, since every file in `dist` is copied into
 * the app (ADR 0026 D-7). The whole Android app is about 49 MB today. Play's
 * base-module limit is 500 MB and it warns a rider installing on mobile data
 * above 200 MB, so a full 100 MiB would roughly triple the app yet stay well
 * under that warning. A **browser's first download** of the app does not move:
 * the realistic files are outside the service worker's precache by their
 * location (`realistic-assets.ts` §`REALISTIC_DIRECTORY`), and are fetched
 * only when a rider picks the realistic world.
 *
 * ⚠️ **The ceiling is room, not a reason to stop counting.** ADR 0099 D-4
 * stands: every new model states what it costs the build, in the pull request
 * that adds it, and `realistic-budget.test.ts` still reads every committed
 * file back off disk against this figure.
 *
 * ## 10 616 301 bytes freed, and the ceiling not lowered — #1293
 *
 * The scanned broadleaves were deleted on the owner's ruling of 2026-11-26
 * ({@link REALISTIC_TRIANGLES}, "The scanned broadleaves, removed"). It
 * landed after the rise to 100 MiB above, so it is measured against that:
 * the set with its transcoder is **38 435 384**, 66 422 216 under 100 MiB,
 * where it was 49 051 685. The room is for the models #3249's lanes add, so
 * this figure stays where the owner's ruling on #3337 put it.
 *
 * ## The downtown kit's facade pieces, inside the 100 MiB — #3334
 *
 * Measured on the committed files, after #1293's deletion above: the kit's
 * GLB and its atlas ({@link REALISTIC_DOWNTOWN_KIT_SURFACES}) add **887 010**
 * (560 112 and 326 898; they were 153 952 before the kit was used properly,
 * PR #3343's look check), so the set with its transcoder is **39 322 394**,
 * 65 535 206 under 100 MiB. Nothing was raised for them. The APK carries the
 * same bytes more, and a browser's first download does not move.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export const REALISTIC_BUILD_BYTES = 100 * MEBIBYTE;

/**
 * The shape of one texture, for {@link estimatedTextureBytes}.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export interface TextureShape {
  readonly width: number;
  readonly height: number;
  /**
   * 8 for half-float RGBA, which is what three makes of an HDR; 4 for 8-bit
   * RGBA; since #618 a compressed format's own, {@link DEVICE_BYTES_PER_TEXEL}.
   */
  readonly bytesPerTexel: number;
  readonly mipmapped: boolean;
}

/**
 * What one texture costs the GPU, estimated. @see REALISTIC_TEXTURE_MEMORY_BYTES
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export function estimatedTextureBytes(shape: TextureShape): number {
  const base = shape.width * shape.height * shape.bytesPerTexel;
  return shape.mipmapped ? (base * 4) / 3 : base;
}

/**
 * What prefiltering an equirectangular sky into an environment map costs.
 *
 * three's `PMREMGenerator` renders it into a cube render target whose face is
 * the largest power of two not over a quarter of the image's width, and never
 * under 256 — six faces at half-float RGBA, each with the prefiltered mip
 * levels down to an 8-texel face — `_setSize` and `_allocateTarget` in
 * `PMREMGenerator.js`, three 0.187.0, read rather than guessed (#3559: 0.185's
 * was one cube-UV atlas, three faces wide and four high, with no mipmaps). The
 * generator's own source cube is released when the generator is disposed,
 * which `three-renderer.ts` does as soon as the map is made.
 *
 * @test-facing held by `realistic-budget.test.ts`, which reads every committed
 * realistic file back off disk against it; the renderer spends it only on the
 * realistic path, which a ride takes only for a rider who chose it (#475)
 */
export function environmentMapBytes(skyWidth: number): number {
  const face = Math.max(256, 2 ** Math.floor(Math.log2(skyWidth / 4)));
  let texels = 0;
  for (let size = face; size >= 8; size /= 2) texels += size * size;
  return 6 * texels * 8;
}

/**
 * The most vertex attribute slots a Delivery program may use — PR #2548:
 * **14**, two under WebGL's floor of 16 (`MAX_VERTEX_ATTRIBS`, which the
 * pinned Chromium, the Mac and tablet Mali GPUs all report), so the next
 * feature has room without packing again. A `mat4` is four slots, anything
 * else one. `three-renderer.ts` §`DELIVERY_PIECE_ATTRIBUTE` says how the belt's
 * obstacles fit: 14 slots with the realistic cars, 12 without (as
 * `delivery-car.test.ts` counts them). #2847's atlas coordinate and body
 * ride in components of attributes already bound, so the cars' three bodies
 * and their picture take no slot of their own.
 *
 * @test-facing `delivery-car.test.ts` and `delivery.browser.spec.ts` hold the
 * belt's programs to it; the product does not read it
 */
export const DELIVERY_MOST_VERTEX_ATTRIBUTES = 14;
