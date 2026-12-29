// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the renderer gives up, and when — #91's thermal criterion as a pure
 * function.
 *
 * > *"Under thermal pressure the renderer reduces internal resolution and/or
 * > frame cap rather than stuttering, and a test asserts the reduction path is
 * > exercised."*
 *
 * ## Why this is a decision table and not a branch inside the render loop
 *
 * The reduction path is the code that runs **only on a hot phone**, which is
 * exactly the code least likely to be exercised by anybody developing on a
 * desktop. Written inline in the render loop it would be unreachable in every
 * test the repository can run (jsdom has no GL, and the browser gate's runner
 * has no thermal API at all), and its first execution would be on a rider's
 * phone at minute fifty of a ride. Written here it is a pure function from two
 * numbers to a quality level, and every rung of the ladder gets a test.
 *
 * ## One input: the frame time — #2289
 *
 * **`recentFrameMs`** is what actually happened. It cannot be missing, because
 * we measure it ourselves. A phone whose thermal API says nothing but whose
 * frames have gone to 60 ms is throttling regardless of what any API declines
 * to tell us.
 *
 * ⚠️ **Until 2026-11-06 there was a second input, Android's thermal forecast**
 * (`PowerManager.getThermalHeadroom()`), and the owner ruled it out on #2289:
 * *"ignore heat entirely. The quality ladder decides on frame time alone, and
 * Android throttles the device itself if it gets too hot."* The Pixel 8 left
 * the realistic world on the forecast at 46 s and 66 s while its frames ran at
 * 59–60 fps (median 16.7 ms, p99 under 25 ms), so a forecast that argued for
 * less work took a ride off a world the device was drawing comfortably. The
 * ladder reads no thermal figure, and {@link QualitySample} carries none.
 *
 * Google's guidance also warns that once a device has overheated the workload
 * must drop **below** the sustainable level to recover, not merely back to it —
 * which is why {@link nextQuality} has hysteresis and why the recovery threshold
 * is not the reduction threshold.
 */

import { TERRAIN_BANDS } from './landform';
import {
  NO_LATE_FRAMES,
  afterClimb,
  afterStepDown,
  countFrame,
  hasRoom,
  stutters,
  type LateFrames,
} from './late-frames';
import { PEOPLE_NEAR_MAX } from './people';
import { MAPPED_BUILDING_REACH_METRES, REALISTIC_STRUCTURE_ITEMS } from './realistic-budget';
import { SCATTER_MAX_ITEMS } from './scatter';
import { STRUCTURE_MAX_ITEMS } from './settlements';
import { MAXIMUM_SCENERY_VARIANTS } from './scenery-models';

/** How hard the renderer is working. Lower is cooler. 5 is a rung of {@link REALISTIC_LADDER} alone. */
export type QualityLevel = 0 | 1 | 2 | 3 | 4 | 5;

/** The edge smoothings a rung may ask for — #4638. @see QualitySettings.edgeSmoothing */
export const EDGE_SMOOTHINGS = ['none', 'fxaa', 'msaa'] as const;

/** One of {@link EDGE_SMOOTHINGS}. */
export type EdgeSmoothing = (typeof EDGE_SMOOTHINGS)[number];

/** What one quality level means to the renderer. */
export interface QualitySettings {
  /**
   * Multiplier on the drawing-buffer size, applied to `devicePixelRatio`.
   *
   * Resolution first, frame rate second — #91 quotes Google naming *"framebuffer
   * resolution and frame rate"* as the two parameters to reduce, and of the two
   * a rider notices resolution far less: the HUD is vector text drawn at full
   * resolution over the top, and the world behind it is a stylised corridor with
   * no fine detail to lose.
   */
  readonly renderScale: number;
  /**
   * The frame cap, in frames per second — {@link DISPLAY_RATE} for "as fast
   * as the display refreshes, and never faster".
   *
   * ⚠️ **Read by `GameView`'s loop since #476, through `frame-pacer.ts`.** It
   * was declared on every rung and read by nothing: every rung drew at the
   * display's rate, and the two rungs whose frame cap is their deepest cut
   * (24, 20) cut nothing it describes. `GameView.test.tsx` §"#476" counts the
   * frames each rung draws.
   */
  readonly frameCap: number;
  /**
   * How many pieces of scenery a frame may carry — #245.
   *
   * ⚠️ **The fourth thing a rung can give up, and the only one whose cost
   * scales with the figure written here.** {@link renderScale} and
   * {@link frameCap} each change one fixed property of a frame, and
   * {@link shading} swaps one material for another. This number *is*
   * `scatter.ts`'s `ScatterBudget.maxItems`, which is also the instances the
   * belt submits, the fragments they shade and the overdraw beside the road —
   * #240's NFR-2 names exactly those three as the budget.
   *
   * ## Where scenery sits on the ladder, argued rather than inherited
   *
   * {@link renderScale}'s own note puts resolution first because *"the world
   * behind [the HUD] is a stylised corridor with no fine detail to lose"*.
   * #243 and #244 gave it fine detail to lose, so that reason cannot simply be
   * carried over; #245 asks for it to be re-made.
   *
   * It is re-made and it lands in the same place, on a ground the older note
   * could not have stood on: **the first slice of this budget is the only
   * reduction on the ladder that is invisible where it is taken.** `scatter.ts`
   * thins towards the rider — `SCATTER_NEAR_BIAS` — so the items that go first
   * are the furthest away, and `world.ts` has already fogged the far end of the
   * view to `FOG_OCCLUSION_AT_VIEW_END` of the horizon colour by the time the
   * rider can see it. A resolution step is visible across the whole screen at
   * once and a frame-rate step is visible in everything that moves; the first
   * third of the scenery is visible in a band the fog has mostly taken.
   *
   * So the scenery goes **with** the first resolution step rather than before
   * it or after it:
   *
   * - **Not before**, as a rung of its own. The slice that is nearly free to
   *   lose is also the slice that buys the least back, so a rung spent on it
   *   alone would be a rung spent for almost nothing — and every rung costs a
   *   visible change, which is the whole of {@link FRAME_MS_RESTORE_BELOW}'s
   *   argument for the hysteresis. Fewer rungs that each do something beat
   *   more rungs that each do little.
   * - **Not after the frame rate.** #245's FR-4 fixes that outer bound
   *   directly — scenery is reduced before frame rate is — and since #482 the
   *   first step down gives up NO frame rate at all: it sheds this budget at
   *   the display's rate, and the first rung that caps below the display's
   *   rate is the **second step down**, which gives up only the frame rate.
   *   "Frame rate given up" means exactly that — a `frameCap` below
   *   {@link DISPLAY_RATE} — and not, as between #476 and #482, "below
   *   {@link TARGET_FRAMES_PER_SECOND}". {@link QUALITY_LADDER} §"The owner's
   *   rulings".
   *
   * ## Why the floor rung is sixty and not zero
   *
   * A corridor with nothing standing beside it leaves a rider no way to read
   * their own speed: what passes the verge is the only motion cue in a world
   * whose road is a repeating surface and whose horizon does not move. That is
   * why #243 exists at all, and a floor rung that took all of it away would
   * ship the world #243 replaced to precisely the riders least able to tell a
   * hot phone from a broken one.
   *
   * ## ⚠️ Provenance — BR-1, and none of these numbers is a measurement
   *
   * 240 → 160 → 160 → 100 → 60 — level 2 is level 1 capped at 30 (#482), so
   * the figure repeats there. Each step that cuts it keeps about two-thirds of
   * the one above and the floor keeps a quarter of the top, which is the shape
   * {@link renderScale} already takes in *pixels*: 1, 0.83, 0.67 and 0.5 square
   * to 1, 0.69, 0.45 and 0.25. That shape is **chosen, not measured.** ADR 0008
   * D-2's rendering gate was waived rather than passed and
   * [#247](https://github.com/openzigs/onyourleft/issues/247) is the 60-minute
   * run on the device floor that would settle it, so every figure here is a
   * **starting position for that measurement to revise** rather than a result
   * it has already produced. `SCATTER_MAX_ITEMS` has carried the same warning
   * for the top rung since #243, and the top rung is that constant rather than
   * a copy of it.
   */
  readonly scatterItems: number;
  /**
   * How many distinct shapes one scenery kind may be drawn as — #367.
   *
   * ⚠️ **The fifth thing a rung can give up, and the only one whose cost is
   * paid in draw calls rather than in fragments.** {@link scatterItems} decides
   * how many instances are submitted; this decides how many *meshes* they are
   * spread over, and a mesh is a draw call — #240's NFR-2, which names draw
   * calls first. Twelve meshes at the top rung against the six #244 spent, and
   * six again at the floor.
   *
   * ## Why it is here and not simply fixed at the maximum
   *
   * #367 asks the question directly: *"`quality.ts` already has a
   * `scatterItems` rung — variants may belong on it, so a throttling phone
   * falls back toward fewer distinct meshes before it loses items."* It does,
   * and the ordering argument is the one {@link scatterItems} already makes
   * from the other end.
   *
   * **Losing a variant is cheaper to look at than losing an item.** An item
   * that goes is a gap in the verge, and {@link scatterItems}' own note is that
   * what passes the verge is the rider's only speed cue. A variant that goes is
   * a second tree that looks like the first tree — which is exactly the world
   * this repository shipped between #341 and #367, and nobody could tell it was
   * a *reduction* rather than a style. So the first variant step is taken on
   * the same rung as the first scenery step, and the floor rung is back to one
   * shape a kind.
   *
   * ⚠️ **It reduces to one, never to zero.** A kind with no shape at all is a
   * kind that is not drawn, and this number is an index bound rather than a
   * count of things to draw: `three-renderer.ts` §`ScatterBelt.setVariants`
   * takes an item's variant modulo it, so zero would be a division by zero and
   * a world with nothing standing beside the road. `quality.test.ts` asserts
   * the floor.
   *
   * ## ⚠️ Provenance — BR-1, and this number is not a measurement either
   *
   * 3 → 2 → 2 → 1 → 1 (level 2 repeats level 1, #482), on the same footing
   * as every other figure on this ladder: ADR 0008 D-2's rendering gate was
   * waived rather than passed and
   * [#247](https://github.com/openzigs/onyourleft/issues/247) is the run that
   * would settle it. What *is* measured is the draw-call arithmetic itself —
   * `game.browser.spec.ts` counts the meshes a frame actually submits at each
   * of these three counts and prints the figure, which is the half that can be
   * checked without a phone.
   */
  readonly sceneryVariants: number;
  /**
   * Whether the world is shaded by a light direction, or flat — #286.
   *
   * ⚠️ **The third thing a rung can give up, and the first that is not a
   * number.** #286 gives the scene one directional light and one ambient, and
   * puts `MeshLambertMaterial` on everything with a form to show — which buys
   * a lit side and a shaded side and costs a shading pass per lit fragment.
   * ADR 0008 D-2's rendering gate was **waived rather than passed** and
   * [#247](https://github.com/openzigs/onyourleft/issues/247)'s run on the
   * device floor is outstanding, so nobody knows what that pass costs on a
   * mid-range phone in a handlebar mount.
   *
   * So the floor rung can lose it. `'flat'` puts back exactly the unlit
   * `MeshBasicMaterial` the renderer used before #286 — the same colours,
   * the same draw calls, no shading pass — and `three-renderer.ts` holds both
   * materials from construction so the swap allocates nothing.
   *
   * ⚠️ **A rung, not a build-time flag, and the reason is the measurement
   * problem.** A build-time choice would have to be made by somebody who knows
   * which device the build will run on, and nobody does: the same bundle is
   * served to a desktop browser and wrapped by `apps/mobile`. A rung is
   * decided by the device itself, from the two signals {@link nextQuality}
   * already reads, and it is the answer #286 records for
   * [#245](https://github.com/openzigs/onyourleft/issues/245)'s question.
   */
  readonly shading: 'lit' | 'flat';
  /**
   * How the riders are grounded on the road — #426.
   *
   * - `'contact'` — one soft ellipse under each rider and the pacer, placed from
   *   `world.ts`'s own sun (`contact-shadow.ts`). One transparent draw for all
   *   of them. **Every rung of {@link QUALITY_LADDER}**, the floor included: a
   *   quad a few hundred pixels across is not what a throttling phone is
   *   short of, and a rider floating over the road is the defect #426 is.
   * - `'map'` — a real shadow map, cast by the riders only, received by a
   *   shadow-catching plane under them. **On no rung of the ladder itself**:
   *   it is {@link RIDER_SHADOW_MAP_RUNG}, the full rung with the map, which
   *   every STYLISED ride starts on since #547 and the ladder takes away
   *   first. ⚠️ A reviewer who remembers "a rider has to ask for it" is
   *   reading the old file: the owner ruled *"use bike shaped shadow over
   *   blob"* after validation 0002 Part T, and a device now has to ask for it
   *   to be OFF ({@link RIDER_SHADOW_MAP_STORAGE_KEY}).
   * - `'none'` — nothing. On no rung either; it is what the browser gate
   *   renders to prove the contact shadow is what darkened the road, and what
   *   a probe that measures the RIDER uses so the shadow is not counted as
   *   part of them.
   */
  readonly riderShadows: 'contact' | 'map' | 'none';
  /**
   * How many bands of ground either side of the road are drawn, innermost
   * first — #458. `landform.ts` §`TERRAIN_BANDS` is the most there are.
   *
   * ⚠️ **The ground is the largest fill in the frame since #458**, which is why
   * it is on the ladder at all: the flat quad it replaced was two triangles,
   * and a landform out to 420 m either side of 460 m of road is about two
   * thousand, lit, most of them far away. What goes first is the OUTSIDE —
   * the bands beyond 300 m, and then beyond 200 m and 135 m — which is the
   * ground `world.ts` has already faded most of the way into the horizon
   * colour, and which the horizon ring's own foot, in that same colour, stands
   * in for once it is gone. So it goes with the first resolution step, on
   * {@link scatterItems}' argument: the slice that costs least to look at is
   * the slice taken first.
   *
   * ⚠️ **It never moves a vertex.** The rung shortens a draw range over the
   * same mesh (`three-renderer.ts` §`TerrainBelt.setBands`), so a tree standing
   * on the ground stands on the same ground at every rung, and the ground at
   * the road's edge — the no-crack guarantee — is in every rung's first band.
   *
   * ## ⚠️ Provenance — BR-1, and this is not a measurement either
   *
   * 12 → 10 → 10 → 9 → 8 (level 2 repeats level 1, #482), on the same footing
   * as every figure on this ladder. What the browser gate measures is the
   * vertex and index counts and the draw range, and
   * `docs/validation/0002-android-shell-and-game.md` Part V is the frame time
   * on a phone.
   */
  readonly terrainBands: number;
  /**
   * How water is drawn — #459.
   *
   * - `'shaded'` — the water shader: the sky reflected with a Fresnel term,
   *   ripples scrolling in the fragment, the edges tinted by depth. No second
   *   render of the scene, which is what a planar reflection would be.
   * - `'flat'` — one colour, unlit, the cheapest thing that still reads as
   *   water beside a road.
   *
   * ⚠️ **Shaded on the target rung only.** Every fragment of water runs the
   *   shader, and it is detail rather than information — nothing about where
   *   the water is changes — so it goes on the first step down, with the
   *   scenery and the far ground, before any rung gives up frame rate. The
   *   browser gate publishes what the shader costs on the valley frame.
   *
   * ## ⚠️ Provenance — BR-1, and this is not a measurement either
   *
   * The rung is chosen, not measured; validation 0002 Part W is the phone.
   */
  readonly water: 'shaded' | 'flat';
  /**
   * How many structures a frame may carry — buildings, signposts and field
   * boundaries, #460.
   *
   * ⚠️ **Its own budget rather than a share of {@link scatterItems}**, because
   * the two are thinned differently: the scenery by a distance-biased rank
   * (`scatter.ts` §`SteadyBudget`), the structures by keeping every building and then
   * the field boundaries nearest the rider (`settlements.ts` §`structuresAt`).
   * A shared budget would let a forest cost a village its houses.
   *
   * It goes on the same rungs as the scenery, for the same reason: what is
   * taken first is the far end of the view, which the fog has mostly taken
   * already.
   *
   * ## ⚠️ Provenance — BR-1, and not a measurement
   *
   * 240 → 120 → 120 → 60 → 40 (level 2 repeats level 1, #482): halved at
   * each of the first two steps that cut it, faster than the scenery's own
   * two-thirds, because what a structure budget takes first
   * is a field's far boundary and a wall 40 m from the road reads as the same
   * field without it. The houses are never what goes: they lead the list.
   * Validation 0002 Part X is the frame time on a phone with the new kinds in
   * view.
   */
  readonly structureItems: number;
  /**
   * How many people this rung draws as bodies — #1541 (`people.ts`): at most
   * `people.ts` §`PEOPLE_NEAR_MAX` (16) within 60 m of the rider, and
   * the rest beyond them. **0 draws nobody**, near or far.
   *
   * **16 on every rung of {@link REALISTIC_LADDER} but its floor, and 0 everywhere else.**
   * The bodies are models, which only the realistic world loads; and the
   * step down to the reduced resolution inside the realistic world gives the
   * near people up whole, with the resolution and the scenery, rather than
   * thinning them, because a street with three people on it reads as emptier
   * than one with none. ⚠️ **Since #3282 the far band goes first**, on rung 3
   * (`scenery.farPeople`): somebody a hundred metres off is a cheaper loss
   * than the person walking past.
   *
   * ## ⚠️ Provenance — the owner's ruling of 2026-10-24, not a measurement
   *
   * "Build now, before #1553's tablet room row, within this issue's stated
   * budget": 16 within 60 m, about 32 000 triangles, 1–2 draw calls, about
   * 1 MiB of animation texture. #5034's twelve people are inside every
   * one of them (`people-body.ts` §`PERSON_ANIMATION_MAX_BYTES`). Validation 0002 Part AJ is the tablet's
   * measurement of whether there is room; if there is not, this goes to 0 on
   * the top rung too until there is. The owner's page's `levers=-people` is
   * the cost pair.
   */
  readonly people: number;
  /**
   * Whether the road and the ground carry their procedural surface detail —
   * #425: a grain on the tarmac, a mottle and a patchwork of fields on the
   * ground, computed in the fragment from where it is.
   *
   * ⚠️ **No texture.** #425 asked for tiled textures, and the photographic
   * ones wait for [#431](https://github.com/openzigs/onyourleft/issues/431);
   * what ships is the half that needs no asset, drawn by arithmetic in the
   * shader, so "no texture reaches the GPU" (#366) still holds and ADR 0022 is
   * not amended.
   *
   * ⚠️ **On the target rung only**, which is #425's own criterion: *"a
   * throttling phone drops textures before it drops frame rate"* — the first
   * step down takes it at the display's rate, and the first rung that caps
   * below the display's rate is the one after (#482). Detail is what goes
   * first because nothing a rider needs lives in it: the gradient is in the
   * road's own colour, which the grain is bounded against (`terrain.ts`
   * §`ROAD_SURFACE_GRAIN`).
   *
   * ## ⚠️ Provenance — BR-1, and not a measurement
   *
   * Validation 0002 Part Y measures the frame time on a phone.
   */
  readonly surfaceDetail: boolean;
  /**
   * How many mip levels coarser the realistic world's photographs are sampled
   * on this rung — [#619](https://github.com/openzigs/onyourleft/issues/619)
   * lever 2: **0** everywhere but {@link REALISTIC_LADDER}'s floor, which takes **1**, so a hot tablet sheds texture bandwidth before it sheds the
   * world.
   *
   * It is a level-of-detail BIAS, added to the mip level the GPU would pick,
   * so every photograph is read one level smaller — a quarter of the texels —
   * and nothing is re-uploaded and no shader is compiled when a rung changes
   * it: `three-renderer.ts` §`REALISTIC_TEXTURE_LOD_BIAS` is one uniform the
   * view sets before it draws.
   *
   * ⚠️ **Read by the realistic world only.** Every stylised rung carries 0 and
   * no stylised material reads it, so no rung of {@link QUALITY_LADDER} can
   * change a stylised pixel through it — `game.browser.spec.ts` §"#619" holds
   * a stylised frame at a bias of 1 identical to the same frame at 0.
   *
   * ⚠️ **One read does not come out coarser by it: the ground's near read
   * under snow** (#4728). That is read mip levels down already, by a number
   * that follows the drawing buffer, and this rung's bias is taken off it
   * first (`realistic-look.ts` §`snowGrainLevelsFor`): under full snow it is
   * as wide a blur on the screen on every rung, and under part snow that is so of the white
   * patches and not of the bare ground between them. So a snowy ground on the
   * floor rung saves none of this bandwidth beside the rider.
   *
   * ## ⚠️ Provenance — the issue's own figure, not a measurement
   *
   * #619 names "one mip lower". What it saves on the Pixel Tablet is the
   * owner's to read, by validation 0002 Part AH, with the owner's page's
   * `?levers=-texture-bias` as the control.
   */
  readonly textureLodBias: number;
  /**
   * Whether the realistic world's soft shade is worked out on the device on
   * this rung — [#4682](https://github.com/openzigs/onyourleft/issues/4682),
   * [ADR 0117](../../../../docs/adr/0117-the-realistic-worlds-clear-day-light-its-grade-and-shade-made-on-the-device.md)
   * D-5.5, *"the quality ladder can switch the shade off"*: **`true` on
   * {@link REALISTIC_LADDER}'s top two rungs and `false` on every other rung
   * of both ladders.** So it is among the first things of the world a ride
   * gives up when frames run late (the maintainer's scope note on #4682,
   * 2026-12-23), with the scenery cyclists and the litter, before any tree or
   * building. ⚠️ It was the top rung's alone until #4933, whose first step
   * takes sharpness and no light.
   *
   * A rung without it bakes nothing and holds none of the window's targets
   * (`shade-window.ts` §`shadeWindowBytes`): no script for a bake, no pass
   * and no texture read that leaves one texel.
   *
   * ⚠️ **It rebuilds no shader**, which is why it can be the first to go. The
   * ladder climbs back up a rung when frames recover, and a program built
   * again on every crossing would stall the frame that crosses. On a rung
   * without it the ground's, the road's and the paths' programs keep the
   * shade's code and read a one-texel texture that says "no shade"
   * (`three-renderer.ts` §`NO_SHADE`); the code itself leaves the road's and
   * the ground's programs only on the rung without {@link surfaceDetail},
   * which is this ladder's last.
   *
   * ⚠️ **Read by the realistic world only**: every stylised rung carries
   * `false`, and no stylised material is shaded by it.
   *
   * ## ⚠️ Provenance — a decision, not a measurement
   *
   * What the shade costs on the tablet is the owner's to read (validation
   * 0002 Part AH, "#4682's rows"), with the owner's page's `?levers=-shade`
   * as the control.
   */
  readonly deviceShade: boolean;
  /**
   * Which of the two worlds this rung draws — [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md)
   * D-3 and D-10.
   *
   * - `'stylised'` — today's world: the Kenney models, #366's vertex colours,
   *   the Lambert/flat pair, the procedural surfaces. **Every rung of
   *   {@link QUALITY_LADDER}**, and the world the precache holds (D-7).
   * - `'realistic'` — the photoscanned world: physically based materials lit
   *   by an HDRI's environment and `world.ts`'s one sun, photographic road and
   *   ground, photoscanned vegetation and the MakeHuman rider. **Only the rungs
   *   of {@link REALISTIC_LADDER}**, which sits above the stylised ladder and
   *   which a ride is on only when its rider chose the realistic world in
   *   Settings (`world-preference.ts`, #475) — D-12: *"offered to riders only
   *   when the world is whole"*, which it has been since layer 3 landed.
   *
   * ⚠️ **A whole world, never a kind at a time.** No rung draws a pack asset
   * from one world beside a pack asset from the other (D-3): on a realistic
   * rung the buildings are layer 3's own built shapes in photographic surfaces
   * rather than Kenney's models (#475), and stepping down leaves the realistic
   * ladder for the stylised ladder's TOP, every kind at once —
   * {@link nextWorldQuality}.
   */
  readonly world: 'stylised' | 'realistic';
  /**
   * Whether the camera may take a picture on this rung — #382,
   * [ADR 0029](../../../../docs/adr/0029-camera-imagery-as-a-data-class.md).
   *
   * ## Why capture is on this ladder at all
   *
   * Encoding a frame is the most expensive thing this client can be asked to do
   * during a ride that is not drawing the world: a canvas `drawImage` of a
   * 1080p video followed by a JPEG encode is tens of milliseconds on the device
   * floor, on the main thread, competing for the same GPU and the same thermal
   * budget as {@link renderScale} and {@link frameCap}. A phone that is already
   * shedding scenery cannot also be re-encoding photographs.
   *
   * ## ⚠️ It goes FIRST, and the argument is the one {@link scatterItems} makes
   * from the other end
   *
   * #382's criterion is that a rung *"drops capture **before** the world is
   * degraded"*, and `quality.test.ts` §"#382" is the ordering assertion: the
   * first rung with `capture: false` is at or before the first rung that
   * reduces anything about the world, and **strictly before** the first rung
   * that caps the frame rate. That is the strongest ordering this ladder can
   * actually carry, and the reason it is not stronger is worth writing down
   * rather than leaving as a near miss:
   *
   * **A rung of its own — level 0 with capture and level 1 identical without it
   * — was considered and rejected.** The rung *indices* on this ladder are
   * owner rulings: #476 chose the 60 fps top rung, #482 chose *"the extra 60
   * fps step"* and made level 2 a frame-rate step and nothing else, and
   * {@link QUALITY_LADDER}'s own table and three comments name those levels by
   * number. Inserting a rung would renumber every one of them, so a feature
   * this milestone does not yet analyse anything with would be rewriting a
   * ladder the owner has ruled on twice. It is dropped on the first step down
   * instead, alongside the resolution — which is the first thing given up, and
   * is given up whole rather than progressively.
   *
   * ## What it does NOT do
   *
   * It does not turn the camera off. `camera/session.ts`
   * §`CameraController.throttle` says why: stopping a track means a second
   * hardware open, and on Android a second permission check, the moment the
   * device cools enough to climb a rung — and an indicator that flickers on the
   * one screen where that is worst. The rung takes away the *work*, not the
   * *permission*, and the live indicator goes on telling the room the truth.
   *
   * ## ⚠️ The realistic ladder, and the one place this is not monotonic
   *
   * {@link REALISTIC_LADDER}'s top rung permits it and its five rungs below do
   * not (#3282, #4933) — and the heat walk `nextWorldQuality` takes is realistic full
   * → realistic rungs 1 to 5 → **stylised full** → stylised reduced, which
   * means capture comes back on the step that leaves realism. That is stated rather than smoothed over, and it is not the
   * flap {@link keepsShadowMap} exists to prevent: leaving realism is a larger
   * saving than the reduced-resolution step inside it — ADR 0026 D-3's own
   * ordering, *"a hot device gives up realism before it gives up frame rate"* —
   * so stylised full is a cheaper configuration than realistic reduced, and
   * this flag is `true` at *full quality on whichever ladder the ride is on*.
   *
   * The reason a flap here costs nothing where the shadow map's cost a ride is
   * that this flag rebuilds no shader and closes no device: `throttle` flips a
   * boolean and the camera stays open — which is why this is a note and not a
   * second latch. ⚠️ **The walk is reachable since #475**, for a rider who chose
   * the realistic world; this note used to add that it was not, and that was
   * never the argument.
   */
  readonly capture: boolean;
  /**
   * Whether the camera may check that anybody is on the bike on this rung —
   * [#390](https://github.com/openzigs/onyourleft/issues/390).
   *
   * ## Why it is on the ladder, when it costs so little
   *
   * A presence check is two draws of the camera into a 32 × 24 canvas and a
   * read-back of 768 pixels, every two seconds — no full-size draw and no
   * encode, which is what puts {@link capture} on this ladder. It is cheap. It
   * is not free: the read-back crosses from the GPU on the thread that draws
   * the world, on a phone that is by definition on this ladder because it is
   * short of headroom. `game.browser.spec.ts` §"what a presence check costs"
   * measures it with the renderer running and publishes the figure.
   *
   * ## ⚠️ It goes FIRST, with {@link capture}, and the argument is
   * {@link scatterItems}' from the other end
   *
   * #390's criterion is that a rung *"drops presence checking **before** the
   * world degrades"*. {@link scatterItems} argues that the slice of the world
   * that costs least to look at goes first; this is the converse — the work
   * that is **not the world at all** goes before any of it. So `presence` is
   * `false` from the first step down, at or before the first rung that reduces
   * anything a rider sees and strictly before the first that caps the frame
   * rate, and `quality.test.ts` §"#390" is the ordering assertion.
   *
   * The reason it cannot go earlier still — a rung of its own, above level 1 —
   * is {@link capture}'s: the rung indices are owner rulings (#476, #482), and
   * inserting one would renumber every one of them for a feature that is off
   * unless a rider turns it on.
   *
   * ## ⚠️ What giving it up does to a ride
   *
   * **Nothing, and that is why it is safe to give up first.** A withdrawn
   * check makes `camera/session.ts` §`CameraController.riderPresence` answer
   * `unknown` at once, and `unknown` is the answer that changes nothing: the
   * ride's auto-pause goes back to exactly the speed-or-cadence rule it had
   * before #390. A hot phone loses the ERG false-positive fix; it never gains a
   * pause. Like {@link capture} it does not turn the camera off, and the live
   * indicator goes on telling the room the truth.
   */
  readonly presence: boolean;
  /**
   * Which of the realistic world's optional belts this rung draws — #3282.
   * One key a belt, `true` drawn and `false` not drawn at all: the scenery
   * cyclists, the litter, the park dressing, the holiday decorations, the far
   * band of people and the parked cars. {@link SCENERY_STOPS_AT} is where
   * each one stops, and every rung's record is made from it by
   * {@link sceneryAt}, so a belt added to {@link OPTIONAL_SCENERY} without a
   * stop is a type error rather than a belt that is always on.
   *
   * #4668: `litter` is the street furniture's looks too (`three-renderer.ts`
   * §`FurnitureBelt.setLooks`) — a street's dressing, both of them, and
   * neither a call: a rung without it draws the four kinds a street always had.
   *
   * **Every key `true` on every stylised rung.** All but the decorations are
   * the realistic world's alone, and the stylised decorations stay as they
   * were: the stylised ladder is not changed by #3282.
   */
  readonly scenery: SceneryShown;
  /**
   * What the nearest realistic trees are drawn at — #3282: `'full'`, the
   * full mesh for the nearest (`realistic-budget.ts` §`REALISTIC_TREE_LEVELS`),
   * or `'middle'`, every tree one level of detail down, the middle mesh where
   * the full one was, once there is one to have (`tree-levels.ts` §`TreeHandOver`). The stylised world
   * reads none of it.
   */
  readonly nearestTrees: 'full' | 'middle';
  /**
   * How far from the rider a mapped building is drawn at all, in metres —
   * #3282: `realistic-budget.ts` §`MAPPED_BUILDING_REACH_METRES` (400) but on
   * the realistic rungs from {@link REDUCED_MAPPED_BUILDING_REACH_METRES} down.
   * What goes is the far end of a town, which the fog has mostly taken; a
   * building nearer than `MAPPED_BUILDING_NEAR_METRES` (150) is never what
   * goes, and a Delivery round's houses are drawn when the rider is near them
   * (`delivery/targets.ts`), well inside either reach.
   */
  readonly mappedBuildingReach: number;
  /**
   * How the frame's edges are smoothed — #4638: `none`, the world drawn
   * straight to the canvas with no antialiasing, as it was before; `fxaa`, one
   * pass over the finished frame; `msaa`, two samples a pixel
   * (`three-renderer.ts` §`EdgeSmoother` has what each draws).
   *
   * ⚠️ **`none` on every rung of both ladders, and the ladder is not where a
   * ride gets its smoothing.** What a smoothed frame costs is paid in pixels,
   * and what a pixel is worth depends on the screen, so it is the device's
   * starting choice, applied on top of the rung as its render-scale ceiling
   * is: {@link startingEdgeSmoothing} and {@link smoothedRung}, which has the
   * measurement. `msaa` is drawn by nothing a rider reaches; it stays
   * drawable so that the measurement can be repeated on another device:
   * `apps/web/browser/realistic.html?smooth=msaa`.
   */
  readonly edgeSmoothing: EdgeSmoothing;
  /** A human-readable name, for the diagnostic line #91 asks to be recorded. */
  readonly label: string;
}

/**
 * The realistic world's optional belts, each a key of
 * {@link QualitySettings.scenery} — #3282. ⚠️ **A belt added under #3249**
 * (the railway track, #3253; the road signs, #3279) adds its key here and its
 * stop to {@link SCENERY_STOPS_AT}, and `three-renderer.ts` reads it; the
 * belt census in `quality-rungs.test.ts` is red for a belt that does not.
 */
export const OPTIONAL_SCENERY = [
  'sceneryCyclists',
  'litter',
  'parkDressing',
  'decorations',
  'farPeople',
  'parkedCars',
  'fieldLife',
  'signalPosts',
  'groundCover',
  'skyline',
] as const;

/** One of {@link OPTIONAL_SCENERY}. */
export type OptionalScenery = (typeof OPTIONAL_SCENERY)[number];

/** Whether each optional belt is drawn. @see QualitySettings.scenery */
export type SceneryShown = Readonly<Record<OptionalScenery, boolean>>;

/**
 * The first rung of {@link REALISTIC_LADDER} that does NOT draw each optional
 * belt — #3282, cheapest loss first: the scenery cyclists and the litter at
 * rung 2, then the park dressing, the decorations, the far band of people and
 * the parked cars at rung 3, and since #3286 the field life with them, and
 * since #4365 the traffic lights. Since #4642 the ground cover beside the
 * road goes at rung 2 too, and since #4643 the town in the distance at rung 3.
 * ⚠️ Each was one rung higher up until #4933 put the sharpness first, on a
 * rung of its own that sheds no belt.
 *
 * ## ⚠️ Provenance — the issue's proposal, for the owner to approve by screenshot
 *
 * #3282 proposes the order and the owner approves it by screenshot; none of
 * it is a measurement. The parked cars (#3278) are not named in the
 * proposal: they go at rung 3 with the park dressing, the other standing
 * dressing a rider does not ride past, and after the cyclists, who move and so
 * draw the eye. The browser gate's per-rung counts are in
 * `browser/realistic-rungs.ts`, and validation 0002 holds the tablet's
 * frame times.
 */
export const SCENERY_STOPS_AT: Readonly<Record<OptionalScenery, number>> = {
  sceneryCyclists: 2,
  litter: 2,
  parkDressing: 3,
  decorations: 3,
  farPeople: 3,
  parkedCars: 3,
  // #3286: the cows, sheep and bales, standing dressing as the parked cars are.
  fieldLife: 3,
  // #4365: the traffic lights at the mapped signals, standing dressing as the
  // parked cars are, and gone with them.
  signalPosts: 3,
  // #4642: the tufts, flowers, leaves and stones beside the road, among the
  // first scenery to go: the picture without them is the picture before #4642.
  // #631 asked that ground cover be drawn at full detail only; since #4933 the
  // rung that only softens the picture keeps it.
  groundCover: 2,
  // #4643: the town in the distance, gone with the rest of the far band.
  skyline: 3,
};

/** The optional belts rung `level` of {@link REALISTIC_LADDER} draws. @see SCENERY_STOPS_AT */
export function sceneryAt(level: number): SceneryShown {
  return Object.fromEntries(
    OPTIONAL_SCENERY.map((key) => [key, level < SCENERY_STOPS_AT[key]]),
  ) as Record<OptionalScenery, boolean>;
}

/** Every optional belt drawn: the realistic top rung's, and every stylised rung's. */
export const ALL_SCENERY: SceneryShown = sceneryAt(0);

/**
 * The mapped buildings' reach from {@link REALISTIC_LADDER}'s rung 4 down —
 * #3282: **250 m**, against `MAPPED_BUILDING_REACH_METRES`' 400. Chosen, not
 * measured: a hundred metres beyond `MAPPED_BUILDING_NEAR_METRES`, so the
 * buildings drawn whole are untouched and what goes is the far level beyond
 * 250 m, in a fog that has taken most of it.
 */
export const REDUCED_MAPPED_BUILDING_REACH_METRES = 250;

/**
 * A frame cap of "the display's own rate": draw on every animation frame the
 * browser offers, which is never faster than the display refreshes — 60 Hz on
 * the Pixel Tablet. Infinite so that `frame-pacer.ts`'s interval is zero and no
 * animation frame is ever skipped, rather than a guessed 60 that would halve a
 * 120 Hz display's rate or be above a 50 Hz one's.
 */
export const DISPLAY_RATE = Number.POSITIVE_INFINITY;

/**
 * #91's target frame rate, and the cap of the first rung that gives up frame
 * rate at all. The two rungs above it draw at the display's rate where the
 * device sustains that — see {@link QUALITY_LADDER}.
 */
export const TARGET_FRAMES_PER_SECOND = 30;

/**
 * The ladder's first step down — resolution, scenery and the other detail —
 * at the display's rate (#482). Named because two rungs are built from it:
 * level 1 is this, and level 2 is this capped at 30. @see QUALITY_LADDER
 */
const REDUCED_AT_DISPLAY_RATE: QualitySettings = {
  renderScale: 0.83,
  frameCap: DISPLAY_RATE,
  scatterItems: 160,
  sceneryVariants: 2,
  terrainBands: 10,
  water: 'flat',
  structureItems: 120,
  people: 0,
  surfaceDetail: false,
  textureLodBias: 0,
  deviceShade: false,
  shading: 'lit',
  riderShadows: 'contact',
  world: 'stylised',
  // ⚠️ The first step down takes it, and takes it whole. @see QualitySettings.capture
  capture: false,
  // #390, with capture and for the converse reason. @see QualitySettings.presence
  presence: false,
  scenery: ALL_SCENERY,
  nearestTrees: 'full',
  mappedBuildingReach: MAPPED_BUILDING_REACH_METRES,
  edgeSmoothing: 'none',
  label: 'reduced resolution and scenery',
};

/**
 * The ladder, coolest last.
 *
 * ## The owner's rulings on frame rate — #476 and #482, 2026-09-22
 *
 * ⚠️ **The top TWO rungs are uncapped, at the display's rate**
 * ({@link DISPLAY_RATE} — 60 Hz on the tablet, and never above the display's
 * own rate), **and only the three below them cap, at 30 → 24 → 20.** So a
 * warming device first gives up resolution and scenery AT the display's rate,
 * and only after that gives up frame rate. **A reviewer who remembers the first
 * step down cutting to 30 fps is reading the old file**: between #476 and #482
 * level 1 took the resolution, the scenery AND the drop from 60 to 30 in one
 * step, and #481's review (finding 4) put that to the owner, who ruled *"I want
 * the extra 60 fps step."* And a reviewer who remembers every rung capping at
 * 30, or this paragraph saying *"there is deliberately no 60 fps rung"*, is
 * reading an older one still — #476 found the cap was read by nothing, so every
 * rung had in fact been drawing at the display's rate, and the owner chose
 * *"allow 60 fps at the top quality rung where the device sustains it, then
 * step down 30 → 24 → 20 as it heats"*.
 *
 * | Level | Label | Frame cap | What that step gives up |
 * |---|---|---|---|
 * | 0 | full | display rate | — |
 * | 1 | reduced resolution and scenery | display rate | resolution, scenery, variety, far ground, structures, water shader, surface detail |
 * | 2 | reduced resolution and scenery, 30 fps | 30 | frame rate **only** — every other figure is level 1's |
 * | 3 | reduced resolution, scenery and frame rate | 24 | resolution, scenery, variety, far ground, structures, frame rate |
 * | 4 | minimum | 20 | resolution, scenery, far ground, structures, frame rate, shading |
 *
 * ⚠️ **Level 2 is a frame-rate step and nothing else, on purpose.** The
 * ruling is "shed resolution and scenery at 60, THEN cap 30 → 24 → 20", and a
 * step that capped at 30 and also cut resolution again would be two
 * reductions a rider sees at once, which is exactly what the ruling took
 * apart. Every figure on it is level 1's; `quality.test.ts` §"#482" asserts
 * that, so a later tuning that slips a second change into it is a red test.
 *
 * #91's arithmetic — *"30 fps is the right target, not a compromise"*, and 60
 * *"doubles the thermal bill for the entire ride"* — is not contradicted; the
 * rulings move who pays it. A cool device draws at the display's rate, and it
 * now takes TWO steps down (on frame time, the one signal since #2289) to
 * return to #91's 30. **What "sustains it" means is the ladder's policy**: a
 * device is stepped down when its frame times say it is hot
 * ({@link FRAME_MS_REDUCE_ABOVE}); a device drawing 40 fps at the top rung that
 * is not is left there, which is still smoother than the 30 it would be
 * stepped down to.
 *
 * ## What "frame rate given up" means, precisely — #482
 *
 * **A rung gives up frame rate when its `frameCap` is below
 * {@link DISPLAY_RATE}.** #245 FR-4 (scenery before frame rate), #425 (surface
 * detail before frame rate) and #459 (the water shader before frame rate) are
 * each stated against that, and each holds: all three are given up at level 1
 * and the first capped rung is level 2. Between #476 and #482 the three were
 * read as "below {@link TARGET_FRAMES_PER_SECOND}", which they passed only
 * because level 1's own drop from 60 to 30 was not counted; the stricter
 * reading is back because the ladder now meets it.
 *
 * ## Where the realistic rungs sit — ADR 0026 D-3
 *
 * {@link REALISTIC_LADDER} starts at this ladder's level 0 with the world
 * swapped, figure for figure but the structures (#506 — it says why), and
 * ends at its level 1 inside the realistic world, with four rungs between:
 * #4933's, which sheds sharpness, and #3282's three that each shed a group of
 * named belts. Every realistic rung draws at the
 * display's rate. The heat walk from the realistic top is realistic full
 * (display) → realistic rungs 1 to 5 (display) → stylised full (display) →
 * stylised reduced (display) → 30 → 24 → 20:
 * realism is given up two steps before any frame rate is, which is D-3's order
 * with room to spare.
 */
export const QUALITY_LADDER: readonly QualitySettings[] = [
  {
    renderScale: 1,
    // #476, the owner's ruling. @see QUALITY_LADDER
    frameCap: DISPLAY_RATE,
    // The target rung takes `scatter.ts`'s own constant rather than a copy of
    // it, so there is one figure for "as much scenery as this program ever
    // draws" instead of two that can drift. @see QualitySettings.scatterItems
    scatterItems: SCATTER_MAX_ITEMS,
    // Every shape the pack gives a kind — #367. The ceiling is
    // `scenery-models.ts`'s own constant rather than a copy of it, for the
    // reason `scatterItems` above takes `SCATTER_MAX_ITEMS`.
    sceneryVariants: MAXIMUM_SCENERY_VARIANTS,
    terrainBands: TERRAIN_BANDS,
    water: 'shaded',
    structureItems: STRUCTURE_MAX_ITEMS,
    people: 0,
    surfaceDetail: true,
    textureLodBias: 0,
    deviceShade: false,
    shading: 'lit',
    riderShadows: 'contact',
    world: 'stylised',
    // The only rung that permits it. @see QualitySettings.capture
    capture: true,
    // #390. @see QualitySettings.presence
    presence: true,
    scenery: ALL_SCENERY,
    nearestTrees: 'full',
    mappedBuildingReach: MAPPED_BUILDING_REACH_METRES,
    edgeSmoothing: 'none',
    label: 'full',
  },
  // ⚠️ The scenery goes here, WITH the first resolution step rather than as a
  // rung of its own — {@link QualitySettings.scatterItems} argues why — and AT
  // the display's rate, which is #482's ruling: this step gives up no frame
  // rate at all. @see QUALITY_LADDER
  REDUCED_AT_DISPLAY_RATE,
  // ⚠️ #482: the frame-rate step, and NOTHING else — level 1 with a 30 fps
  // cap. @see QUALITY_LADDER §"Level 2 is a frame-rate step and nothing else"
  {
    ...REDUCED_AT_DISPLAY_RATE,
    frameCap: TARGET_FRAMES_PER_SECOND,
    label: 'reduced resolution and scenery, 30 fps',
  },
  {
    renderScale: 0.67,
    frameCap: 24,
    scatterItems: 100,
    sceneryVariants: 1,
    terrainBands: 9,
    water: 'flat',
    structureItems: 60,
    people: 0,
    surfaceDetail: false,
    textureLodBias: 0,
    deviceShade: false,
    shading: 'lit',
    riderShadows: 'contact',
    world: 'stylised',
    capture: false,
    presence: false,
    scenery: ALL_SCENERY,
    nearestTrees: 'full',
    mappedBuildingReach: MAPPED_BUILDING_REACH_METRES,
    edgeSmoothing: 'none',
    label: 'reduced resolution, scenery and frame rate',
  },
  // ⚠️ The only rung that is flat. Resolution and frame rate are given up
  // twice each before the shading is given up once, because a rider notices a
  // softer world far less than a world that has stopped having a sun in it —
  // the same ordering argument {@link QualitySettings.renderScale} makes for
  // resolution going before frame rate.
  //
  // ⚠️ And sixty pieces of scenery rather than none, which is the one figure on
  // this ladder that does not go to its own floor:
  // {@link QualitySettings.scatterItems} §"Why the floor rung is sixty and not
  // zero" says what an empty verge costs a rider.
  {
    renderScale: 0.5,
    frameCap: 20,
    scatterItems: 60,
    sceneryVariants: 1,
    terrainBands: 8,
    water: 'flat',
    structureItems: 40,
    people: 0,
    surfaceDetail: false,
    textureLodBias: 0,
    deviceShade: false,
    shading: 'flat',
    riderShadows: 'contact',
    world: 'stylised',
    capture: false,
    presence: false,
    scenery: ALL_SCENERY,
    nearestTrees: 'full',
    mappedBuildingReach: MAPPED_BUILDING_REACH_METRES,
    edgeSmoothing: 'none',
    label: 'minimum',
  },
];

/**
 * The frame time above which a sample is hot — the ladder's only input since #2289.
 *
 * ## ⚠️ A ride at 25 frames a second does not step down on this alone — #4709
 *
 * Measured on the test tablet on 2026-12-23: a minute at about 25 a second in
 * a dense town, 33 to 43 % of its frames late, and the realistic ladder stayed
 * on its top rung throughout. That is this number and
 * {@link SUSTAINED_SAMPLES} working as written, not a fault in the loop that
 * feeds them. On a 60 Hz display a frame is shown after 16.7, 33.3 or 50 ms,
 * so 25 a second is a mix of 33.3 ms and 50 ms frames, and only the 50 ms
 * ones are hot. A hot frame adds one to the pressure; a 33.3 ms frame argues
 * for nothing and takes one off ({@link step}); a frame under
 * {@link FRAME_MS_RESTORE_BELOW} starts it again from nought. So the pressure
 * reaches thirty only where more of the frames are late than not for long
 * enough, with none shown on time in between: two late in three does it, a
 * steady 20 a second does it, and the tablet's two in five never does.
 *
 * ⚠️ **Lowering this number is not the way to hold a ride to #4637's floor**,
 * 99 frames of 100 on time at 30 a second. It must stay above 33.4, or every
 * rung that is capped at 30 would read its own cap as hot, and a threshold
 * between 33.4 and 50 is the same test as this one on a 60 Hz display. What
 * does it is the SHARE of late frames in a window, and since #4933 the
 * realistic ladder counts that beside this rule and steps down on either:
 * `late-frames.ts`, whose "late" is this same number. So the ride above steps
 * down now, once that window is full. The stylised ladder still has this
 * rule alone.
 * `quality.test.ts` §"a ride at 25 frames a second" holds both halves.
 */
export const FRAME_MS_REDUCE_ABOVE = 45;

/** The frame time below which quality is allowed back up. */
export const FRAME_MS_RESTORE_BELOW = 30;

/**
 * How long the measurement must agree before quality moves, in samples.
 *
 * A rider passing through a tunnel, a garbage collection, or one dropped frame
 * must not change the renderer's settings. #91's criterion is about a *sustained*
 * condition, and a single-sample trigger would make the resolution flicker on
 * ordinary jitter.
 *
 * ## ⚠️ A sample is a DRAWN frame, so the window is longer lower down — #482
 *
 * Since #476 the ladder is fed one sample per drawn frame (`frame-pacer.ts`
 * §"What the ladder is told"), so thirty samples are not a fixed duration. On
 * a 60 Hz display, with frames that cost less than a vsync:
 *
 * | Rung | Cap | Thirty samples take |
 * |---|---|---|
 * | 0, 1 | display rate | 0.5 s |
 * | 2 | 30 | 1.0 s |
 * | 3 | 24 | 1.25 s |
 * | 4 | 20 | 1.5 s |
 *
 * **Decided, not merely noted: this stays a count of drawn frames rather than
 * a duration.** #481's review (finding 2) asked for one or the other, and the
 * count wins on three grounds. (1) Lower rungs are cheaper, so the heat they
 * are reacting to builds more slowly; a window that lengthens as the ladder
 * descends asks a hot device to be hot for longer before it gives up more,
 * which is the direction Google's recovery guidance leans, and it lengthens
 * the recovery window by the same factor, which damps the 30 ↔ 24 flicker
 * {@link FRAME_MS_RESTORE_BELOW} exists to prevent. (2) A duration would need a
 * clock inside {@link nextQuality}, which is pure and is handed two numbers;
 * the time between samples is the pacer's, not the ladder's, and a second
 * clock is how the two would come to disagree. (3) Since #482 the first two
 * steps down — the ones a warming device takes first — both happen at the
 * display's rate, so the slower windows are only ever reached by a device that
 * has already been stepped down twice. The slowest is a second and a half, at
 * the floor. `frame-pacer.test.ts` §"how long the ladder takes to react"
 * pins the table, so changing this number or a cap changes it visibly.
 */
export const SUSTAINED_SAMPLES = 30;

/** What the policy is tracking between calls. */
export interface QualityState {
  readonly level: QualityLevel;
  /** Consecutive samples arguing for a change, signed: positive means hotter. */
  readonly pressure: number;
}

/** A fresh ride starts at the target quality. */
export const INITIAL_QUALITY: QualityState = { level: 0, pressure: 0 };

/** One measurement. @see nextQuality */
export interface QualitySample {
  /** A recent frame time in milliseconds. */
  readonly frameMs: number;
  /**
   * How long that frame's picture was shown, where the ride is held at a rate
   * below its rung's — #5006. Absent, it is {@link frameMs}. Read by the
   * realistic ladder's minute of smooth riding and by nothing else.
   */
  readonly stoodMs?: number | undefined;
  /**
   * Whether that picture came late for the rate the ride is held to, which on a
   * 90 or 120 Hz display can be under {@link FRAME_MS_REDUCE_ABOVE} — #5006.
   * Read by the realistic ladder's count of late frames and by nothing else.
   */
  readonly late?: boolean | undefined;
}

/**
 * The quality level after one more measurement.
 *
 * Pure: same state and sample in, same state out. The renderer applies the
 * result; it does not decide it.
 */
export function nextQuality(state: QualityState, sample: QualitySample): QualityState {
  const { level, pressure } = step(state, sample, QUALITY_LADDER.length - 1);
  return { level, pressure };
}

/**
 * One measurement's worth of movement on a ladder of `last + 1` rungs, and
 * whether it wanted to step down past the last one — which only
 * {@link nextWorldQuality} cares about, because only the realistic ladder has
 * somewhere to go when it runs out.
 */
function step(
  state: QualityState,
  sample: QualitySample,
  last: number,
): QualityState & { readonly pastTheFloor: boolean } {
  const hot = isHot(sample);
  const cool = isCool(sample);

  // Neither: the measurement argues for nothing, so any accumulated pressure
  // decays rather than persisting. Without this a phone that was briefly hot an
  // hour ago would still be one sample from a reduction.
  if (!hot && !cool) {
    return { ...state, pressure: decayToward(state.pressure, 0), pastTheFloor: false };
  }

  const pressure = hot ? Math.max(0, state.pressure) + 1 : Math.min(0, state.pressure) - 1;
  if (Math.abs(pressure) < SUSTAINED_SAMPLES) {
    return { level: state.level, pressure, pastTheFloor: false };
  }

  const wanted = hot ? state.level + 1 : state.level - 1;
  const level = clampLevel(wanted, last);
  // Pressure resets on a change so the next rung needs its own sustained run,
  // rather than the ladder being descended in consecutive frames.
  return {
    level,
    pressure: level === state.level ? pressure : 0,
    pastTheFloor: wanted > last,
  };
}

/** The settings for a level. */
export function qualitySettings(level: QualityLevel): QualitySettings {
  return QUALITY_LADDER[level] as QualitySettings;
}

/**
 * The top rung with a real shadow map for the riders — #426's second half, and
 * since #547 **what every stylised ride starts on**.
 *
 * ## Which rungs keep the map — #547's decision
 *
 * **This one, and no other.** A stylised ride starts here unless the device
 * has turned the map off ({@link readShadowMapChoice}); the first reduction
 * the ladder takes — on frame time, as for every other rung — lands on level
 * 1, which has no map, and {@link keepsShadowMap} keeps it off for the rest of
 * that ride however cool the device gets. So the
 * map is still the FIRST thing given up, which is where #426 put it, and
 * #547's owner ruling moves only where a ride starts. Level 1 does not keep
 * it, on the evidence rather than against it: Part T measured the map as
 * costing nothing in steady state on the Pixel Tablet, and nothing on any
 * device where the ladder has already stepped down once — T5, twenty minutes
 * with the map on, is not run yet. A device warm enough to step down is the
 * device that measurement has not spoken for.
 *
 * ## Why it is above the ladder rather than on it
 *
 * {@link QUALITY_LADDER} climbs back to level 0 whenever a device runs cool,
 * so a map ON level 0 would be re-entered by every cool device after a step
 * down — each entry a rebuild of every lit program, which is a stall, which is
 * a frame-time spike that pushes the ladder down again (#448's review). A rung
 * the ladder never climbs to by itself is what makes the drop one-way: a ride
 * starts here, and leaves at its first step down for good.
 *
 * ⚠️ **It is the full rung with one field changed**, so a measurement of it
 * against level 0 is a measurement of the shadow map and nothing else.
 *
 * ⚠️ **The start of a ride used to stall with it**: Part T's first 12 s on the
 * tablet had a GPU 99th percentile of 4 950 ms. `three-renderer.ts`
 * §`prepare` compiles every program the rung draws with — the shadow pass's
 * included — before the ride's first frame, and `GameView` draws no world
 * until it has; `game.browser.spec.ts` §"#547" counts the programs linked in
 * the first frames with and without it. How a rider turns it off: nowhere on a
 * screen — {@link RIDER_SHADOW_MAP_STORAGE_KEY} says why.
 */
export const RIDER_SHADOW_MAP_RUNG: QualitySettings = {
  ...(QUALITY_LADDER[0] as QualitySettings),
  riderShadows: 'map',
  label: 'full, with a rider shadow map',
};

/**
 * The settings a ride draws with at a level — {@link qualitySettings}, except
 * that a ride that still has the shadow map gets {@link RIDER_SHADOW_MAP_RUNG}
 * in place of level 0, and loses it the moment the ladder steps down.
 * Whether it ever comes back that ride is {@link keepsShadowMap}'s: it does not.
 */
export function rungFor(level: QualityLevel, shadowMap: boolean): QualitySettings {
  return level === 0 && shadowMap ? RIDER_SHADOW_MAP_RUNG : qualitySettings(level);
}

/**
 * Whether a ride that started with the shadow map still has it at this level —
 * the LATCH that makes "the first thing given up" stay given up.
 *
 * ⚠️ **{@link rungFor} alone would flap, and did until #448's review.** The
 * ladder climbs back to level 0 whenever the device cools, and `rungFor(0,
 * true)` is the map rung, so every 0 → 1 → 0 round trip turned the map off and
 * on again. Each change rebuilds the riders' and the catcher's shader programs
 * (`three-renderer.ts` §`applyRiderShadows`), which is a stall; a stall is a
 * frame-time spike; and a frame-time spike is what pushes the ladder down
 * again. So once any step down has been seen, the answer is `false` for the
 * rest of the ride, whatever the level does next.
 *
 * ⚠️ **Unchanged by #547**, and it matters more now: the map being the default
 * makes every stylised ride one that can lose it, where before #547 only a
 * device that asked could.
 *
 * Fed its own previous answer on every level change — `GameView` holds it in
 * a ref and re-reads the device's choice only when a ride STARTS, which is
 * what resets the latch. Pure: the state is the caller's.
 */
export function keepsShadowMap(wanted: boolean, level: QualityLevel): boolean {
  return wanted && level === 0;
}

/**
 * Where a device that does NOT want the shadow map says so: THIS device's
 * `localStorage`, the way `hud/announce-preference.ts` keeps announcements —
 * a GPU is a property of the device, not of the athlete.
 *
 * ⚠️ **Inverted by #547, and a reviewer who remembers `"on"` asking for the map
 * is reading the old file.** The map is the stylised world's default now, and
 * only the value {@link SHADOW_MAP_OFF} turns it off; `"on"`, which Part T of
 * validation 0002 used to set, is simply the default again. The key is kept,
 * name and all, because Part T3 still has to measure the map OFF on the same
 * build, and a device that set `"on"` for Part T4 must not find it off.
 *
 * ⚠️ **There is no control for it on any screen, deliberately.** It exists to
 * be MEASURED (validation 0002 Part T sets it through
 * `apps/mobile/tools/webview-probe.mjs`). A Settings switch is a product
 * decision #547 did not ask for.
 */
export const RIDER_SHADOW_MAP_STORAGE_KEY = 'oyl.game.riderShadowMap';

/** The one value of {@link RIDER_SHADOW_MAP_STORAGE_KEY} that turns the map off — #547. */
export const SHADOW_MAP_OFF = 'off';

/**
 * Whether this device draws the shadow map on a stylised ride — yes, unless it
 * stored {@link SHADOW_MAP_OFF}. Any failure to read is the default, which is
 * yes: a storage a browser has blocked is not a device asking for less.
 */
export function readShadowMapChoice(
  storage: { getItem(key: string): string | null } | undefined,
): boolean {
  try {
    return storage?.getItem(RIDER_SHADOW_MAP_STORAGE_KEY) !== SHADOW_MAP_OFF;
  } catch {
    return true;
  }
}

/**
 * Where THIS device may cap the render scale for a measurement — #3358.
 *
 * ## Why it exists
 *
 * A realistic lap race on a high-pixel-ratio iPad ran at about 29 fps, and the
 * ladder left it on level 0: {@link FRAME_MS_REDUCE_ABOVE} calls a 34 ms frame
 * neither hot nor cool, so no step down is ever taken and `renderScale` stays 1.
 * Whether that frame rate is bought with pixels is the question, and the way to
 * answer it is to draw the same ride at 0.83 and 0.67 and read the frame times.
 * This key is the debug override that does it in the shipped app, where the
 * owner's harness page and its `?levers=` are not reachable.
 *
 * ⚠️ **There is no control for it on any screen, deliberately**, on
 * {@link RIDER_SHADOW_MAP_STORAGE_KEY}'s ground: it exists to be MEASURED, set
 * from the page over the Web Inspector bridge (or `webview-probe.mjs` on
 * Android).
 *
 * ⚠️ **Since #3401 a stored value REPLACES the device's own starting ceiling**
 * ({@link startingRenderScaleCap}), so on an iPhone or iPad `"1"` draws the
 * ladder's own rungs again: the reading without the 0.67 start that the
 * owner's second ride compares against.
 *
 * ⚠️ **It is a ceiling, never a floor or a multiplier.** A rung that already
 * draws at or below it is drawn as the ladder says, so a hot device still steps
 * down to 0.67 and 0.5 underneath it, and nothing stored here can make a frame
 * draw more pixels than the rung would ({@link capRenderScale}). ⚠️ The
 * realistic rungs that give sharpness up give it up from the ceiling, not from
 * 1, since #4933 ({@link deviceRung}).
 */
export const RENDER_SCALE_STORAGE_KEY = 'oyl.game.renderScale';

/**
 * The render-scale ceiling this device stored under
 * {@link RENDER_SCALE_STORAGE_KEY}, or `undefined` for none. Only a number in
 * (0, 1] is a ceiling: anything else — absent, empty, not a number, zero,
 * negative, above 1, or a storage that cannot be read — is no ceiling at all,
 * because a stray value must not blur a rider's world or ask it for more pixels.
 */
export function readRenderScaleCap(
  storage: { getItem(key: string): string | null } | undefined,
): number | undefined {
  try {
    // Absent and not-a-number are NaN, which fails both comparisons; empty and
    // blank are 0 to `Number`, which fails the first.
    const cap = Number(storage?.getItem(RENDER_SCALE_STORAGE_KEY) ?? Number.NaN);
    return cap > 0 && cap <= 1 ? cap : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A rung with its `renderScale` held to `cap` — #3358. The rung itself, the
 * same object, when there is no cap or it does not bind, so an uncapped ride
 * hands the renderer exactly the ladder's own settings.
 */
export function capRenderScale(
  settings: QualitySettings,
  cap: number | undefined,
): QualitySettings {
  return cap === undefined || settings.renderScale <= cap
    ? settings
    : { ...settings, renderScale: cap };
}

/**
 * The render scale an iPhone or iPad starts a ride at — #3401, the owner's
 * ruling of 2026-11-29: *"high-DPR WebKit (iOS and iPadOS) starts at render
 * scale 0.67 … The quality ladder still steps up and down from there."*
 *
 * ## The measurement it rests on
 *
 * A realistic lap race (7 bots, 200 W) on a current test iPad, 1180×820 CSS px
 * at a pixel ratio of 2, 90 s per setting through {@link RENDER_SCALE_STORAGE_KEY}:
 *
 * | Ceiling | Megapixels | fps | p50 | p99 | frames over 50 ms |
 * |---|---|---|---|---|---|
 * | none | 3.87 | 27.3 | 38 ms | 52 ms | 34 |
 * | 0.83 | 2.66 | 45.2 | 21 ms | 36 ms | 0 |
 * | 0.67 | 1.74 | 55.4 | 17 ms | 25 ms | 1 |
 *
 * The frame rate follows the pixels, so that ride is limited by fill rate. A
 * 38 ms frame is neither hot ({@link FRAME_MS_REDUCE_ABOVE}) nor cool
 * ({@link FRAME_MS_RESTORE_BELOW}), so the ladder alone never took it off 1.
 *
 * ## ⚠️ A ceiling, as the measurement was — not a rung
 *
 * It is applied exactly as a stored value is ({@link capRenderScale}), because
 * that is what was measured. The ladder still moves on frame time from level
 * 0, and every rung keeps its own scenery and frame cap: level 1 and 2 draw
 * at 0.67 rather than 0.83, and the floor still draws at its own 0.5. (Those are
 * the stylised ladder's levels. The realistic ladder's rungs below its top are
 * 0.83 of 0.67 since #4933: {@link deviceRung}.) **It is
 * not a lower rung the ladder may climb out of**: at 0.67 the frames are about
 * 17 ms, which is cool, so a ladder free to raise the resolution would climb
 * back to 1 and stop there at 38 ms, the ride the ruling exists to end.
 * Aiming the ladder at 60 on every device was the other choice in #3401, and
 * it is not this one; no threshold moves for any device.
 *
 * ⚠️ Provenance: one 90 s simulated ride per setting on one iPad. The owner's
 * ruling asks for a second reading on a real ride, and this is the number to
 * change if that reading disagrees.
 */
export const HIGH_DPR_WEBKIT_RENDER_SCALE = 0.67;

/**
 * The device pixel ratio from which an iPhone or iPad starts at
 * {@link HIGH_DPR_WEBKIT_RENDER_SCALE} — #3401. 2, the measured iPad's own;
 * every current iPhone and iPad is 2 or 3.
 */
export const HIGH_DEVICE_PIXEL_RATIO = 2;

/** What {@link startingRenderScaleCap} is told about this device — #3401. */
export interface RenderScaleDevice {
  /**
   * Which native shell this is (`support/capacitor.ts` §`shellKind`), or
   * `undefined` for a browser. Only `'ios'` — the iOS and iPadOS app, where
   * every page is drawn by WebKit — starts lower.
   */
  readonly shell: 'android' | 'ios' | undefined;
  /** `window.devicePixelRatio` at the start of the ride. */
  readonly devicePixelRatio: number;
}

/**
 * The render-scale ceiling a ride starts with, read once at its start —
 * #3401. What this device stored under {@link RENDER_SCALE_STORAGE_KEY} when
 * that is a ceiling ({@link readRenderScaleCap}); otherwise
 * {@link HIGH_DPR_WEBKIT_RENDER_SCALE} in the iOS app at a pixel ratio of
 * {@link HIGH_DEVICE_PIXEL_RATIO} or more; otherwise none, which is every
 * Android device and every browser, drawn exactly as before.
 *
 * ⚠️ **The iOS shell, not the user agent.** iPadOS Safari reports itself as a
 * Mac, and a Mac is not what was measured; the shell's own platform is the one
 * answer that names an iPhone or iPad and nothing else.
 */
export function startingRenderScaleCap(
  storage: { getItem(key: string): string | null } | undefined,
  device: RenderScaleDevice,
): number | undefined {
  return (
    readRenderScaleCap(storage) ??
    (device.shell === 'ios' && device.devicePixelRatio >= HIGH_DEVICE_PIXEL_RATIO
      ? HIGH_DPR_WEBKIT_RENDER_SCALE
      : undefined)
  );
}

/**
 * The render scale a smoothed frame is drawn at — #4638: **0.83**, the
 * ladder's own first step in pixels ({@link REDUCED_AT_DISPLAY_RATE}), which
 * is what pays for the pass. At 1 the ride is choppier on the tablet:
 * {@link smoothedRung} §"Why not at full resolution".
 */
export const SMOOTHED_RENDER_SCALE = 0.83;

/**
 * The edge smoothing a ride starts with, read once at its start — #4638:
 * `fxaa` in the Android app at a pixel ratio of {@link HIGH_DEVICE_PIXEL_RATIO}
 * or more, and `none` everywhere else, which is the iOS app, every browser and
 * every screen of fewer pixels, drawn exactly as before.
 *
 * ⚠️ **Only where it was measured.** {@link smoothedRung} draws the smoothed
 * frame at 0.83 of the screen's pixels. On a screen of one pixel a CSS pixel
 * that is a visibly softer picture, and in the iOS app a ride already starts
 * at 0.67 ({@link HIGH_DPR_WEBKIT_RENDER_SCALE}), where the pass would be a
 * cost with nothing given up for it and no reading of what it does to that
 * frame. Neither is asked to pay for something nobody timed there.
 *
 * ⚠️ **A device that stored a render-scale ceiling starts with none**, on the
 * ground #3401 gives for its own starting ceiling: the stored value exists to
 * be measured, and `"1"` under {@link RENDER_SCALE_STORAGE_KEY} is how the
 * shipped app draws the ladder's own rungs again, the frame this one is
 * compared against.
 */
export function startingEdgeSmoothing(
  storage: { getItem(key: string): string | null } | undefined,
  device: RenderScaleDevice,
): EdgeSmoothing {
  if (readRenderScaleCap(storage) !== undefined) return 'none';
  return device.shell === 'android' && device.devicePixelRatio >= HIGH_DEVICE_PIXEL_RATIO
    ? 'fxaa'
    : 'none';
}

/**
 * A rung drawn with the device's starting smoothing — #4638. A realistic rung
 * at full resolution is drawn at {@link SMOOTHED_RENDER_SCALE} with the
 * smoothing over it; every other rung is the rung itself, the same object.
 *
 * ## The measurement it rests on
 *
 * The project's test tablet (a 2560×1600 screen at a pixel ratio of 2), the
 * Central Park loop at the realistic top rung with the ladder held, 240 s a
 * run from a skin temperature of 26.1 to 26.5 °C, validation 0002 Part AH's
 * instrument (the rows are there, under #4638). Two figures are two runs:
 *
 * | Frame | Presents a second | Intervals over 20 ms | GPU clock, mean |
 * |---|---|---|---|
 * | `main` | 49.6, 49.1 | 20.0 %, 21.2 % | 709, 702 MHz |
 * | unsmoothed, with #4638's saving | 54.0, 53.7 | 10.3 %, 10.6 % | 734, 728 MHz |
 * | `fxaa` at full resolution | 50.8, 50.6 | 12.9 %, 13.8 % | 792, 787 MHz |
 * | `msaa`, two samples | 29.1 | 38.7 % | 846 MHz |
 * | 0.83 of the pixels, unsmoothed | 54.3 | 9.5 % | 596 MHz |
 * | **0.83 with `fxaa`** | 53.7, 53.3 | 10.4 %, 11.4 % | 697, 688 MHz |
 *
 * The pass alone costs three frames a second and the two samples twenty-five.
 * At 0.83 the pass costs the GPU less than the pixels given up for it: the
 * GPU's clock is below `main`'s, and the frame rate is four above `main`'s
 * and 0.4 below the unsmoothed frame's, which is inside the 0.5 that `main`'s
 * own two runs differ by. On the page's `town=streets` road, where #4638 had
 * nothing to save, it is about 0.5 below `main`: the table in the next section.
 *
 * ## Why not at full resolution, which is sharper
 *
 * The owner's direction on #4638 (2026-12-22) is to prefer full resolution
 * unless a street route shows a reason not to. It shows one, and it is
 * **choppiness**, not the average: the frame is at the GPU's ceiling (848 MHz)
 * there, and it misses by several refreshes at a time. `town=streets`, two
 * runs a row, the same instrument, 240 s:
 *
 * | Frame | Presents a second | Intervals over 34 ms | Over 67 ms, count | GPU clock, mean |
 * |---|---|---|---|---|
 * | `main` | 57.3, 57.4 | 0.5 %, 0.3 % | 7, 8 | 779, 786 MHz |
 * | `fxaa` at full resolution | 55.5, 52.3 | 2.0 %, 3.7 % | 28, 112 | 801, 816 MHz |
 * | **0.83 with `fxaa`** | 56.9, 56.8 | 1.1 %, 1.1 % | 19, 14 | 741, 737 MHz |
 *
 * On Central Park it is the same: 64 and 58 intervals over 67 ms at full
 * resolution, 8 and 14 at 0.83, 9 and 6 on `main`. The owner puts looks before
 * frames but does not want the ride choppy, and the epic (#4637) asks for no
 * frame over 67 ms. No row here meets that, `main`'s included; full resolution
 * is much the furthest from it.
 *
 * ⚠️ **It is a softer picture as well as a smoother one.** Every edge loses
 * its steps; a leaf and the grain of the road lose some of their detail to
 * the same pass and to the screen stretching 0.83 back to 1. Whether that is
 * the better picture on the tablet is the owner's eye, and
 * {@link startingEdgeSmoothing} is the one line that turns it off.
 *
 * ⚠️ **The ladder softens it, and then switches it off.** Since #4933 the
 * rungs below the top draw {@link SMOOTHED_RENDER_SCALE} of their own 0.83,
 * smoothed: 0.69 of the screen's width, so the first step down gives up 31 % of
 * the pixels on this device too, and no edge gains its steps back. The floor,
 * the one realistic rung without the surface detail, keeps the pixels it has
 * been brought down to and drops the pass, so a ride that is too hot for every
 * rung above it stops paying for it before it leaves the world. The stylised
 * world is never smoothed: nothing here measured it.
 *
 * ⚠️ Provenance: one tablet and two roads, one or two runs a row.
 */
export function smoothedRung(settings: QualitySettings, smoothing: EdgeSmoothing): QualitySettings {
  return smoothing === 'none' || settings.world !== 'realistic'
    ? settings
    : {
        ...settings,
        edgeSmoothing: settings.surfaceDetail ? smoothing : 'none',
        renderScale: settings.renderScale * SMOOTHED_RENDER_SCALE,
      };
}

/**
 * A rung as this device draws it: with its starting smoothing
 * ({@link smoothedRung}) and under its render-scale ceiling
 * ({@link capRenderScale}) — #4933. The rung itself, the same object, on a
 * device with neither.
 *
 * ⚠️ **On a realistic rung the ceiling is what the top rung is drawn at, and
 * the rung's own scale is a share of it.** As a plain ceiling it would swallow
 * the first step down: an iPad starts at 0.67, rung 1's 0.83 is above that, and
 * the step meant to give up sharpness would give up nothing and be followed by
 * one that takes scenery. The stylised rungs are drawn under it as they always
 * were.
 */
export function deviceRung(
  settings: QualitySettings,
  smoothing: EdgeSmoothing,
  cap: number | undefined,
): QualitySettings {
  const smoothed = smoothedRung(settings, smoothing);
  if (cap === undefined || settings.world !== 'realistic') return capRenderScale(smoothed, cap);
  const top = smoothing === 'none' ? 1 : SMOOTHED_RENDER_SCALE;
  return capRenderScale(smoothed, Math.min(cap, top) * settings.renderScale);
}

/**
 * The realistic world's rungs — [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md)
 * D-3, above {@link QUALITY_LADDER}, coolest last.
 *
 * ## Why a ladder of its own rather than two more rungs on that one
 *
 * D-3: *"the realistic world is a second set of rungs above it. It is chosen
 * by the rider … and — like {@link RIDER_SHADOW_MAP_RUNG} — it is never
 * entered by the thermal logic on its own."* {@link nextQuality} climbs back
 * to level 0 whenever a device runs cool, so realism inserted above level 0
 * would be climbed to by every cool device — the floor device included, which
 * D-3 says is never defaulted to realism. A ladder of its own, left by
 * {@link nextWorldQuality} and never re-entered, is the same latch the shadow
 * map has, for a whole world.
 *
 * ## Six rungs, each shedding one named thing — #3282 and #4933
 *
 * Until #3282 there were two: full, then the stylised ladder's first step
 * down inside the realistic world, and then the stylised world for the rest
 * of the ride. A slower tablet lost realism while its frames were still
 * drawing what a rider gives up first. #3282 made them five, and #4933 put a
 * sixth in front, sharpness before any scenery. Now, cheapest loss first:
 *
 * | Rung | Label | What that step gives up |
 * |---|---|---|
 * | 0 | realistic | — |
 * | 1 | realistic, softer | sharpness: {@link REDUCED_AT_DISPLAY_RATE}'s render scale, 0.83 of what the ride started at; capture and presence checking |
 * | 2 | realistic, no cyclists or litter | the scenery cyclists, the litter, the ground cover; since #4682 the soft shade worked out on the device ({@link QualitySettings.deviceShade}) |
 * | 3 | realistic, no park dressing or decorations | the park dressing, the holiday decorations, the far band of people, the parked cars |
 * | 4 | realistic, simpler trees and a shorter town | the nearest trees one level of detail down; mapped buildings beyond {@link REDUCED_MAPPED_BUILDING_REACH_METRES} |
 * | 5 | realistic, reduced resolution and scenery | the rest of the stylised ladder's first step down: scenery, variety, far ground, water shader, surface detail, the near people; one mip coarser (#619); the edge smoothing, where the device has it |
 *
 * and then the stylised top. **No rung lowers the frame cap**, so a hot
 * device still gives up realism before it gives up frame rate (D-3). A
 * built-in route may hold a ride on any of them at a steady 30 (#5006,
 * `presets/presets.ts` §`STEADY_PRESETS`): that is the route's, not a rung's.
 * {@link nextWorldQuality} says what moves a ride down them and back up;
 * only a step past the last leaves realism, for good. `quality-rungs.test.ts`
 * holds that each rung differs from the one above in exactly the fields named
 * here, and walks them.
 *
 * ⚠️ **Capture and presence go on rung 1**, with the first thing the world
 * gives up and never after it: #382's and #390's ordering, the work that is
 * not the world before any of it.
 *
 * ⚠️ **Sharpness first, and on a rung of its own** — #4933, the maintainer's
 * decision of 2026-12-26. A ride now steps down for stuttering as well as for
 * being slow, so the first step is one many rides will take, and it may take
 * no tree, building or light. It is a share of the pixels the DEVICE starts a
 * ride at and not a scale of its own ({@link deviceRung}), or the iOS app,
 * which starts at 0.67, would step down to the frame it already draws.
 *
 * ⚠️ **The floor is the second rung there was before #3282**, its every figure
 * kept, plus what the rungs above it shed: so a device that reaches it draws less
 * than it did, never more, before the world is given up.
 *
 * ## ⚠️ Provenance — the issue's proposal, not a measurement
 *
 * The order is #3282's proposal, for the owner to approve by screenshot. What
 * each rung submits is measured in the pinned Chromium
 * (`browser/realistic-rungs.ts`), and what it saves on the tablet is
 * validation 0002's frame-time rows for #3282.
 *
 * ⚠️ **Selected only by the rider, since #475.** D-12: the realistic world is
 * offered to riders only when it is whole, and it has been whole since layer 3
 * landed. A ride starts on this ladder only when its rider chose the realistic
 * world in Settings (`world-preference.ts`), off by default on every device
 * (D-3); `GameView.tsx` is the one module the product ships that names it, and
 * `realistic-offered.test.ts` fails the build if another does. The owner's
 * harness page, `apps/web/browser/realistic.html`, still reaches it too.
 *
 * ⚠️ **Except the structures, since [#506](https://github.com/openzigs/onyourleft/issues/506)**,
 * and a reviewer who remembers "exact copies … with the world swapped" is
 * reading the old file. Both realistic rungs carry
 * `realistic-budget.ts` §`REALISTIC_STRUCTURE_ITEMS` (36) where the stylised
 * rungs carry 240 and 120: since #500 a realistic building costs up to 640
 * triangles, and 240 of them put the worst realistic frame at about 450 000
 * against `REALISTIC_FRAME_TRIANGLES`' 300 000. The houses are not what goes —
 * `settlements.ts` §`structuresAt` lists every building before any boundary —
 * so what the realistic world gives up is the far field walls, hedges and
 * fences. Every OTHER figure is still the stylised rung's.
 *
 * ⚠️ Provenance: every other figure is the stylised rung it is copied from, so
 * it is BR-1 exactly as they are. What realism costs on the tablet is #457's
 * device run and `realistic-budget.ts`; the soak is validation 0002 Part Z.
 */
/** The realistic top rung — the stylised target with the world swapped. @see REALISTIC_LADDER */
const REALISTIC_TOP: QualitySettings = {
  ...(QUALITY_LADDER[0] as QualitySettings),
  // #506. @see REALISTIC_STRUCTURE_ITEMS
  structureItems: REALISTIC_STRUCTURE_ITEMS,
  // #1541: the people, down to the floor. @see QualitySettings.people
  people: PEOPLE_NEAR_MAX,
  // #4682: worked out here and on the rung that only softens. @see QualitySettings.deviceShade
  deviceShade: true,
  world: 'realistic',
  label: 'realistic',
};

/** #4933 rung 1: sharpness, and the work that is not the world. No tree, building or light. */
const REALISTIC_SOFTER: QualitySettings = {
  ...REALISTIC_TOP,
  renderScale: REDUCED_AT_DISPLAY_RATE.renderScale,
  // #382 and #390: with the first thing given up. @see QualitySettings.capture
  capture: false,
  presence: false,
  label: 'realistic, softer',
};

/** #3282 rung 2: the scenery cyclists and the litter, and since #4682 the shade. */
const REALISTIC_NO_CYCLISTS: QualitySettings = {
  ...REALISTIC_SOFTER,
  scenery: sceneryAt(2),
  // #4682: and the shade worked out on the device, before any of the world it shades.
  deviceShade: false,
  label: 'realistic, no cyclists or litter',
};

/** #3282 rung 3: the park dressing, the decorations, the far people and the parked cars. */
const REALISTIC_NO_DRESSING: QualitySettings = {
  ...REALISTIC_NO_CYCLISTS,
  scenery: sceneryAt(3),
  label: 'realistic, no park dressing or decorations',
};

/** #3282 rung 4: the trees one level of detail down, and a shorter town. */
const REALISTIC_SIMPLER: QualitySettings = {
  ...REALISTIC_NO_DRESSING,
  scenery: sceneryAt(4),
  nearestTrees: 'middle',
  mappedBuildingReach: REDUCED_MAPPED_BUILDING_REACH_METRES,
  label: 'realistic, simpler trees and a shorter town',
};

export const REALISTIC_LADDER: readonly QualitySettings[] = [
  REALISTIC_TOP,
  REALISTIC_SOFTER,
  REALISTIC_NO_CYCLISTS,
  REALISTIC_NO_DRESSING,
  REALISTIC_SIMPLER,
  // The stylised first step down, at the display's rate, inside the realistic
  // world — #482, and the second rung there was before #3282. Its render scale
  // is given up on rung 1 since #4933. The heat walk
  // never raises the cap: realistic 60 → … → 60 → stylised full 60 → 30 → 24 → 20.
  {
    ...REALISTIC_SIMPLER,
    scenery: sceneryAt(5),
    scatterItems: REDUCED_AT_DISPLAY_RATE.scatterItems,
    sceneryVariants: REDUCED_AT_DISPLAY_RATE.sceneryVariants,
    terrainBands: REDUCED_AT_DISPLAY_RATE.terrainBands,
    water: REDUCED_AT_DISPLAY_RATE.water,
    surfaceDetail: REDUCED_AT_DISPLAY_RATE.surfaceDetail,
    // #1541: the near people go with the resolution, whole. @see QualitySettings.people
    people: 0,
    // #619 lever 2: one mip coarser, the only rung that is. @see QualitySettings.textureLodBias
    textureLodBias: 1,
    label: 'realistic, reduced resolution and scenery',
  },
];

/**
 * The realistic ladder's floor — #3282: the last rung a ride draws before it
 * leaves realism.
 *
 * @test-facing the suites name the floor by this rather than by an index that
 * #3282 and #4933 moved; the product reaches it through {@link worldRung}
 */
export const REALISTIC_FLOOR = REALISTIC_LADDER[REALISTIC_LADDER.length - 1] as QualitySettings;

/** Where a ride that may be realistic is on the two ladders. */
export interface WorldQualityState {
  /** Whether the ride is still on {@link REALISTIC_LADDER}. Once false, false for the ride. */
  readonly realistic: boolean;
  /** The level on whichever ladder {@link realistic} names. */
  readonly quality: QualityState;
  /**
   * How many more drawn frames the realistic ladder ignores — #2289. Absent or
   * 0: every sample is fed. `Infinity` while the realistic world is still
   * arriving ({@link ARRIVING_REALISTIC_QUALITY}), and
   * {@link REALISTIC_SETTLING_SAMPLES} from the moment it is handed to the
   * view ({@link realisticWorldArrived}). Read only while {@link realistic}.
   */
  readonly settling?: number;
  /** How often the frames are late, and how long they have not been — #4933. Absent: none counted yet. */
  readonly late?: LateFrames;
  /** Which rule stepped the ladder down, on the one state that is a step down inside realism. */
  readonly steppedBy?: StepRule;
}

/**
 * The two rules a realistic ride steps down on — #4933.
 *
 * - `'slow-run'` — the mean: {@link SUSTAINED_SAMPLES} more late frames than
 *   not. The only rule that leaves realism.
 * - `'late-share'` — the stutter: `late-frames.ts` §`LATE_FRAMES_IN_WINDOW`
 *   late frames in the last `LATE_WINDOW_FRAMES`.
 */
export type StepRule = 'slow-run' | 'late-share';

/**
 * A ride the rider started in the realistic world.
 */
export const INITIAL_REALISTIC_QUALITY: WorldQualityState = {
  realistic: true,
  quality: INITIAL_QUALITY,
};

/**
 * How many drawn frames the realistic ladder ignores once the realistic world
 * is handed to the view — #2289.
 *
 * ## Why the first frames of the realistic world are not evidence
 *
 * The view builds the realistic world on the first frame drawn after the swap
 * (`three-renderer.ts` §`#applyWorld`): its programs are linked and its
 * textures uploaded on the frame that first draws them, as three does unasked.
 * Those frames measure the swap, not the world. ⚠️ **Since #2663 that first
 * frame is `prepare`'s**, drawn into one pixel before any is shown
 * (`GameView.tsx` §`prepareRoundRef`), so the frames this window ignores are
 * mostly the wait for it, in which nothing is drawn; the window is kept for
 * whatever a warm-up does not reach. ⚠️ **Since #4362 there is no swap**: a
 * realistic ride waits for its world on a loading screen, the view is handed
 * it before its first frame, and the ride starts once that frame is prepared
 * — so the frames ignored are the ride's first, drawn with everything
 * uploaded. The window stays, unchanged, as cheap insurance against what a
 * warm-up does not reach; the realistic report (`realistic-report.ts`) still
 * records what those frames cost, so a tablet reading can retire it.
 * ⚠️ **That the swap was what
 * took the Pixel 8 out of realism is NOT what was measured**: the owner's
 * 2026-11-06 reading on #2289 put load-phase pressure at a peak of 3 of 30,
 * and the heat forecast, since removed from the ladder, was the cause. This
 * window is kept because it is cheap and tested, not because it fixed that.
 *
 * ## Why this number
 *
 * {@link SUSTAINED_SAMPLES}: one whole decision window. The ladder cannot be
 * moved by fewer than that many hot samples, so a swap that costs fewer slow
 * frames than this cannot by itself start a step; a swap that costs more is a
 * world the device is not drawing comfortably, and the window after it is
 * the ladder's again. ⚠️ **Chosen, not measured on a phone**: the lane that
 * wrote it could not run one. Every realistic ride now records what its
 * settling cost — `realistic-report.ts`, shown under Settings › Game world —
 * so the owner's next Pixel 8 ride measures it, and this is the constant to
 * change if that reading says the swap costs more frames than this.
 *
 * ⚠️ It does **not** raise {@link FRAME_MS_REDUCE_ABOVE} or
 * {@link SUSTAINED_SAMPLES}: a realistic world that is genuinely too slow
 * still leaves, {@link REALISTIC_SETTLING_SAMPLES} frames later than before.
 */
export const REALISTIC_SETTLING_SAMPLES = SUSTAINED_SAMPLES;

/**
 * A ride that chose the realistic world, while that world is still arriving —
 * #2289. The ladder is not fed at all: what the view draws meanwhile is the
 * stylised world (`three-renderer.ts` §`#applyWorld`), and its frame times say
 * nothing about the realistic one. {@link realisticWorldArrived} starts the
 * settling. ⚠️ Since #4362 the world has arrived before the view is built,
 * so this holds only from the press until the view is handed the world,
 * before any frame is drawn.
 */
export const ARRIVING_REALISTIC_QUALITY: WorldQualityState = {
  ...INITIAL_REALISTIC_QUALITY,
  settling: Number.POSITIVE_INFINITY,
};

/**
 * The state once the realistic world is handed to the view: the next
 * {@link REALISTIC_SETTLING_SAMPLES} drawn frames are ignored, then the ladder
 * is fed — #2289. A ride that has left realism is returned as it is.
 */
export function realisticWorldArrived(state: WorldQualityState): WorldQualityState {
  return state.realistic ? { ...state, settling: REALISTIC_SETTLING_SAMPLES } : state;
}

/**
 * The next state after one more measurement, on whichever ladder the ride is.
 *
 * ## Two rules down and one up — #4933
 *
 * Within {@link REALISTIC_LADDER} a ride steps down one rung on EITHER of two
 * rules ({@link StepRule}): {@link nextQuality}'s own run of slow frames, or
 * the share of late frames in a window, which is what a ride that stutters at
 * a fair average trips (`late-frames.ts` has the figures and the recorded runs
 * they were chosen from). It climbs one rung after a minute or more of smooth
 * riding, less the riding that was not (`late-frames.ts` §`hasRoom`), and not on
 * {@link SUSTAINED_SAMPLES} comfortable frames, half a second, as it did
 * before and as the stylised ladder still does: a stutter is all comfortable
 * frames between the late ones, and that climb would have undone each step at
 * once.
 *
 * ⚠️ **The stylised ladder reads neither.** No stylised ride was recorded, and
 * its first step takes scenery with the sharpness.
 *
 * ⚠️ **The share never leaves realism**, so stuttering cannot take a rider out
 * of the world they chose: on the last realistic rung it does nothing.
 *
 * **Stepping down past the last rung on the slow run leaves realism**
 * for the stylised ladder's level 0 — the TOP of that ladder, every kind at
 * once (D-3) — and nothing ever steps back: a device that was too hot for
 * realism once this ride is not handed it again the moment it cools, because
 * each switch is a whole world of textures uploaded or freed, and that stall is
 * itself a frame-time spike that would push it straight back down. The same
 * argument {@link keepsShadowMap} makes, for the same reason.
 *
 * ## Except while a Delivery round runs — #2513
 *
 * With `holdRealism`, a step past the realistic floor holds the floor instead
 * of leaving. A Delivery round's houses are the town's mapped buildings
 * (`delivery/targets.ts`, ADR 0059 D-4.1), and the stylised world draws no
 * mapped building at all, so a round that left realism kept counting houses
 * the rider could no longer see: on the owner's tablet, a marker by an empty
 * verge and "Next house 0 ft" beside nothing. ADR 0059 D-3.1 runs Delivery in
 * the realistic world and D-3.4 accepts more dropped frames on the tablet for
 * it, so the round keeps the world its houses are drawn in. `GameView` passes
 * it only while a round is running; an ordinary ride, and a round that has
 * ended, leave as before.
 *
 * Pure: the state is the caller's.
 */
export function nextWorldQuality(
  state: WorldQualityState,
  sample: QualitySample,
  holdRealism = false,
): WorldQualityState {
  if (!state.realistic) {
    return { realistic: false, quality: nextQuality(state.quality, sample) };
  }
  // #2289: the world is arriving, or its first frames are the swap's.
  // @see REALISTIC_SETTLING_SAMPLES
  const settling = state.settling ?? 0;
  if (settling > 0) {
    return { ...state, settling: settling - 1 };
  }
  const last = REALISTIC_LADDER.length - 1;
  const { level } = state.quality;
  const late = countFrame(
    state.late ?? NO_LATE_FRAMES,
    sample.frameMs,
    isHot(sample) || sample.late === true,
    sample.stoodMs,
  );
  // A comfortable frame ends a run of slow ones and starts none towards a
  // climb: a realistic ride climbs on `hasRoom` alone. @see late-frames.ts
  const moved = isCool(sample)
    ? { level, pressure: 0, pastTheFloor: false }
    : step(state.quality, sample, last);
  if (moved.pastTheFloor && !holdRealism) {
    return { realistic: false, quality: INITIAL_QUALITY };
  }
  if (moved.level > level) {
    return movedTo(moved.level, afterStepDown(late), 'slow-run');
  }
  // Never past the floor: leaving realism is for the rest of the ride.
  if (level < last && stutters(late)) {
    return movedTo(clampLevel(level + 1, last), afterStepDown(late), 'late-share');
  }
  if (level > 0 && hasRoom(late)) {
    return movedTo(clampLevel(level - 1, last), afterClimb(late));
  }
  return { realistic: true, quality: { level, pressure: moved.pressure }, late };
}

function movedTo(level: QualityLevel, late: LateFrames, steppedBy?: StepRule): WorldQualityState {
  return {
    realistic: true,
    quality: { level, pressure: 0 },
    late,
    ...(steppedBy === undefined ? {} : { steppedBy }),
  };
}

/**
 * The settings a ride draws with in a {@link WorldQualityState}.
 */
export function worldRung(state: WorldQualityState): QualitySettings {
  return state.realistic
    ? (REALISTIC_LADDER[state.quality.level] as QualitySettings)
    : qualitySettings(state.quality.level);
}

/** Whether this sample argues for less work. Frame time alone — #2289. */
function isHot(sample: QualitySample): boolean {
  return frameTimeHot(sample);
}

/** Whether this sample's frame time argues for less work. */
export function frameTimeHot(sample: QualitySample): boolean {
  return sample.frameMs > FRAME_MS_REDUCE_ABOVE;
}

/** Whether this sample argues for more: the frames are comfortable. */
function isCool(sample: QualitySample): boolean {
  return sample.frameMs < FRAME_MS_RESTORE_BELOW;
}

function decayToward(pressure: number, target: number): number {
  if (pressure > target) {
    return pressure - 1;
  }
  return pressure < target ? pressure + 1 : target;
}

function clampLevel(level: number, last: number): QualityLevel {
  const clamped = level < 0 ? 0 : level > last ? last : level;
  return clamped as QualityLevel;
}
