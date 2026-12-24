# ADR 0117: The realistic world's clear-day light, a grade inside AgX, the road in its photograph's hue, and shade made on the device

- **Status**: **Accepted, 2026-12-22**, with each of D-7's eight questions answered as recommended
  ([ruling](https://github.com/openzigs/onyourleft/pull/4687#issuecomment-7974197470)). It
  was taken in the maintainer's session, which the owner has let accept ordinary ADRs; the owner
  did not answer the eight one by one and can reverse any of them. **One figure changed after it**,
  in review: the haze is as thin as `world.ts` allows (0.68 at sea level) and not the 0.62 the
  ruling read, which left the end of the road showing (D-1.5). D-1 to D-4 are built in
  [#4639](https://github.com/openzigs/onyourleft/issues/4639)'s pull request. D-5 is decided here
  and built by [#4682](https://github.com/openzigs/onyourleft/issues/4682)
- **Date**: 2026-12-22
- **Deciders**: **the owner**, through the maintainer's session named above. **The author** wrote the wording and
  chose every figure marked *this project's own number*
- **Issue**: [#4639](https://github.com/openzigs/onyourleft/issues/4639), of the epic
  [#4637](https://github.com/openzigs/onyourleft/issues/4637). The measurements behind it are
  [spike 0051](../spikes/0051-one-built-in-route-as-far-as-three-js-goes.md) and the tablet rows in
  [validation 0002](../validation/0002-android-shell-and-game.md) Part AH, "#4639's rows"
- **Number**: **0117**. When this was written on 2026-12-22, `main` held ADRs up to 0115 and
  0116 was claimed by the then-open pull request
  [#4636](https://github.com/openzigs/onyourleft/pull/4636) (#4408's late corridor), which has
  since merged as [ADR 0116](0116-a-late-corridor-is-taken-up-while-the-ride-runs.md). No open
  pull request named 0117
- **Supersedes, in part**, each for the clause named and nothing else:
  - [ADR 0026](0026-realistic-game-world.md) **D-9**, its second bullet: *"Baked lighting and
    ambient occlusion are texture or vertex data produced by D-5's pipeline"*. They may also be
    worked out on the device while a ride runs (D-5 here)
  - ADR 0026 **D-9**, as the code carried it out: the sun and the sky *solved* so that a
    horizontal surface receives exactly what the stylised world gives it, at an exposure of 1. On
    a clear day they are now the shares of D-1, and the exposure is D-2's
  - ADR 0026, *What does not change*: *"A photographic road **modulates** that tint and never
    replaces it"*. The tint keeps its luminance, exactly, and takes its hue from the photograph
    (D-3)

  ADR 0026 gains one dated `## Amendments` entry pointing here; its body is not edited
  ([ADR 0013](0013-adr-amendments.md))
- **Leaves standing**: the rest of ADR 0026. D-9's three statements about classes stand whole: the
  realistic world adds **no light class**, its sky is still an environment map and not a light,
  and the one `DirectionalLight` is still `world.ts`'s sun, so `three-seam.test.ts` is unchanged.
  D-2's `WebGLRenderer`, D-4's sources, D-6's budgets and D-10's two renderer paths stand. The
  gradient cue stands: `terrain.ts` §`MINIMUM_TINT_CONTRAST_RATIO` and the wear's clamp
  (`road-wear.ts` §`MAXIMUM_WEAR_SHARE`) hold as they did. **Trainer control is untouched**:
  nothing here is read by anything that commands a trainer

## Context

On 2026-12-22 the owner asked for one built-in route pushed as far as three.js goes, saw the
before and after pictures of spike 0051, said *"the detail is much better"*, and asked how to get
closer to a commercial cycling game's look. The epic #4637 followed. Its first rule is that most of
the gain must reach **every** route, imported and open-world ones included.

Spike 0051 found that the cheap steps need no fixed course: the road's colour, the air and the
surfaces are a few lines in programs the frame already runs. It also found there is no frame time
to spare, and that its first three steps together raised the graphics chip's clock by 10.6 to
11.9 % on the tablet. [#4638](https://github.com/openzigs/onyourleft/issues/4638) then made room.

**The owner ruled against a grade twelve days earlier.** On 2026-12-10, closing
[#701](https://github.com/openzigs/onyourleft/issues/701), the owner ruled: *"no grade. The
realistic world keeps AgX alone … Reopen if a tablet ride shows the world's colour is off."* The
pictures the owner chose on 2026-12-22 were drawn with a grade (spike 0051's step S2), and #4639
asks for the *"colour changes"* of that showcase. This ADR reads the later request as reopening
that ruling, and its acceptance says so (D-7 question 1). `realistic-light.ts` gave three
reasons for no grade; D-2.4 answers each.

Three things in ADR 0026 stand in the way of building those steps as product code:

1. **D-9's light is solved, not chosen.** `realistic-light.ts` scales the sky until a horizontal
   surface receives the stylised world's ambient share (0.4) and leaves the sun at the stylised
   world's intensity, at an exposure of 1 that *"nothing here scales"*. That is an even light. The
   sky fills every shadow to 40 % and nothing in the picture is brighter than anything else for
   long. The look the owner chose has a stronger sun against a weaker sky.
2. **The road's colour.** ADR 0026 says a photographic road modulates the gradient tint and never
   replaces it, so the realistic road is the tint's slate blue with the asphalt photograph as a
   grain. It reads as a blue sheet. It is the most visible fault in every "before".
3. **Baked light comes from D-5's pipeline**, off the device. That cannot reach an imported or an
   open-world route, whose road is not known until the ride. Measured for #4639 on the project's
   test tablet: working the light out on the device for a whole 2.5 km stretch takes a median of
   6.5 s and 22.6 MB of texture, about 2.6 s a kilometre. A whole route cannot be worked out while
   it loads.

## Decision

### D-1 — On a clear day the sun is stronger and the sky weaker

On a realistic frame with no weather (no dusk, no rain, no overcast), the light departs from the
solved one by these shares (`realistic-look.ts` §`CLEAR_DAY_LIGHT`):

| What | Share of the solved value |
|---|---|
| The sun's lamp | 1.5, and a warm white (`0xfffcf6`) |
| The sky's fill (the environment map's intensity) | 0.78 |
| The leaves' sun and sky (the foliage's own two uniforms) | 1.35 and 0.8 |
| The haze (fog density) | 0.68 at sea level, and never under `world.ts`'s floor (D-1.5) |
| The exposure | 1.06 |

They are spike 0051's step S2, the figures the owner saw, but for the haze's. They are *this project's own numbers*
and not a measurement of a sky.

1. **A horizontal surface now receives 1.212** of light where D-9 solved 1
   (`0.78 · 0.4 + 1.5 · 0.6`).
2. **Nothing lit can clip.** ADR 0026 D-10 owes a statement of what the realistic path can clip.
   The brightest face `world.ts` allows receives 1.50 at this light and exposure, against the
   16.3 at which three's AgX reaches white. `realistic-look.test.ts` holds that to `world.ts`'s
   own constants.
3. **The sky drawn behind the world is as bright as it was**, and so is the haze that converges
   on it. Only the sky's share of the *light* is less.
4. **Dusk, rain and an overcast keep the solved light.** The owner ruled on each of those looks
   by number (`realistic-light.ts`, `weather-look.ts`); none of those numbers changes.
5. **The haze still hides the end of the road.** `world.ts` builds 400 m of road ahead and says the
   cut end is never less than 0.75 faded (`MINIMUM_VIEW_END_OCCLUSION`), however thin the air is.
   Spike 0051's 0.62 of the density would have left it 0.68 faded at sea level, and 0.41 on the
   highest land there is, where the solved light has 0.95 and 0.75: a straight edge in the
   distance. So the clear day's haze is the thinnest that floor allows and no thinner, at every
   altitude: 0.68 of the density at sea level, and the whole of it above about 3 300 m, where the
   floor already binds (`world.ts` §`CLEAREST_FOG_SHARE`, §`thinnedFogDensity`).

### D-2 — A colour grade inside AgX, through three's own hook

The realistic world's tone mapping is three's AgX with a look in the place AgX leaves for one:
a slope of (1.012, 1, 0.982), a power of 1.2 and a saturation of 1.18
(`realistic-look.ts` §`REALISTIC_GRADE`, spike 0051's figures, *this project's own numbers*).

1. **It is written into `CustomToneMapping`**, the function three ships empty for an application
   to replace. Its text is three's own `AgXToneMapping`, taken from the chunk at load, renamed
   and given one line. Nothing of AgX is copied into this repository, and three's
   `AgXToneMapping` is not touched. A three upgrade that moves AgX, its look's place or the hook
   fails the load, not the picture.
2. **It costs a few instructions in programs that already tone-map**, and no pass.
3. **It applies in every weather**, because a tone mapping is part of every compiled program and
   changing it compiles them all again. The grade's power deepens the mid-tones, so a frame under
   dusk, rain or an overcast is drawn at the one exposure that puts a middle grey (0.18) back
   exactly where three's AgX drew it: about 1.40, **solved by bisection and not chosen**
   (§`GRADE_NEUTRAL_EXPOSURE`). What the grade still changes in those looks is contrast and
   saturation.
4. **The three reasons `realistic-light.ts` gave for no grade**, and what became of each.
   *Every colour gate was measured through AgX*: the browser gates that read a colour through the
   tone mapping were run again under the grade, and #4639's pull request lists which moved. The
   road's cue is a luminance contrast in the material's colour, before any tone mapping.
   *There was nothing to grade towards*: there is now, the owner's choice of 2026-12-22.
   *A grade must reach three's own background material*: the hook is the renderer's tone mapping,
   which three's background material reads as every other material does, so the sky is graded
   with the world and there is no seam.

### D-3 — The road's colour is the photograph's hue at the tint's luminance

The road is drawn at the gradient tint's luminance, exactly, in the mean hue of the asphalt
photograph it already samples (`realistic-look.ts` §`tarmacColour`).

1. **The gradient cue is the luminance and it is not moved.** `MINIMUM_TINT_CONTRAST_RATIO` is a
   luminance contrast by its own text: *"a road surface cannot be given a shape, so it is given
   luminance instead"*. The three tints differ in luminance and hardly in hue (all three are a
   slate blue). The result's luminance is the tint's to the last digit, so every contrast
   `terrain.test.ts` and `road-wear.test.ts` hold is the contrast it was.
2. **Nothing is set by eye.** There is no colour constant. The hue is the photograph's smallest
   mip, which the road's program already reads for its grain, so it costs no texture read. A
   different asphalt photograph is a different road colour.
3. **Paint keeps its own colour.** A fragment whose vertex colour is a line's is not tarmac.
4. Side streets and junctions wear the road's own material, so they change with it.

### D-4 — The surfaces vary, inside the bounds they already had

1. **The tarmac's tone** drifts by up to 3 % either way over patches about 9 m and 37 m across.
   It is one more term of the road's wear, added before the wear's clamp, so with a wheel track
   or a patch the carriageway still moves by no more than `MAXIMUM_WEAR_SHARE` (4 %), which is
   the arithmetic that keeps the gradient cue. Spike 0051 drew 14 % and held no such bound.
2. **The grass's tone** varies between a lush and a dry tint over patches about 22 m and 77 m
   across. The two tints' midpoint is exactly 1, so the variation is around the colour `world.ts`
   chose for the route and does not move it.
3. **The verge is worn**: from where the verge's gravel ends (0.9 m from the road's edge) the
   grass thins toward dry earth, broken up by noise, and is grass again by 3.2 m. Never under a
   winter's slush. Beside the *ridden* road only: a footpath's verge needs the view from above
   that #4682 makes.
4. All three are arithmetic over the fragment's world position. **No texture is sampled and no
   draw call is added.** Each fades out with distance, where noise at a grazing angle aliases.

**What the quality ladder switches off.** The three variations go with the surface detail: the
realistic ladder's last rung (`surfaceDetail: false`) builds the road and the ground without their
code, and a rung above builds them with it again. **The light, the grade and the road's hue stay
on every realistic rung.** They are how the world is lit and coloured, not things drawn in it: a
world whose colour changed on a rung step would read as a fault, and switching the grade compiles
every program again on a device that is already late. This is an exception to the epic's rule
that the ladder can switch each step off, and it is D-7's question 5.

### D-5 — Soft shade may be worked out on the device, in a window that follows the rider

This is the decision #4682 builds on. Nothing of it is built by #4639.

1. **Baked light may be made on the device.** Soft shadow and the shade under trees and beside
   buildings are still *texture data read by the ground's, the road's and the paths' programs*,
   as ADR 0026 D-9's second bullet has them. What changes is where the texture comes from: it may
   be drawn on the device while the ride runs, from what the frame already holds, and not only by
   D-5's pipeline before the build.
2. **It adds no light class and no shadow map.** The scenery neither casts into nor receives from
   a `DirectionalLight`'s shadow map: ADR 0026 D-9's *"a shadow map over the scenery is measured
   … before deciding"* stands, and this is not one. `three-seam.test.ts` is unchanged.
3. **A window, not a route.** At most two textures of a fixed size cover a square of ground
   around the rider: the scene from the sun, and the scene from above. Their origin is snapped to
   whole texels, so what is near the rider is the same texels from one bake to the next and
   nothing near pops. They are drawn again every few tens of metres.
4. **From what the frame already holds.** A re-bake draws the plants and buildings the frame
   already lists. It asks for no scene of its own: that is where the spike's bake spent its
   script time, and it is what makes an open-world ride the same case as a fixed route.
5. **Inside the budgets.** The two textures are counted against `REALISTIC_TEXTURE_MEMORY_BYTES`.
   A re-bake is spread over frames so that no frame is late for it. The render targets it needs
   inside the frame loop join the reviewed list `realistic-renderer.test.ts` holds (#703), each
   with its reason. The quality ladder can switch the shade off.
6. **A built-in route may read the same two textures from a file** made by D-5's pipeline. Whether
   such a file is a derived database under the ODbL is
   [#4641](https://github.com/openzigs/onyourleft/issues/4641)'s question, not this ADR's.

### D-6 — Reversing it

Each part has one switch, and the owner's page (`realistic.html`) carries each as a lever:
`-clear-light` (D-1 and D-2), `-tarmac-hue` (D-3) and `-surface-variation` (D-4). With all three
off the page draws the world as it was before #4639. The product reads none of them. To reverse a
part for good, its constant is set to the solved value (`SOLVED_LIGHT`) or its flag's default to
`false`, in one file.

### D-7 — The questions for the owner, and their answers

Each has the pictures named in #4639's pull request beside it. **All eight were answered as
recommended on 2026-12-22** ([ruling](https://github.com/openzigs/onyourleft/pull/4687#issuecomment-7974197470));
the questions stand below as they were asked.

1. **Does the request of 2026-12-22 reopen the ruling of 2026-12-10 on #701, *"no grade"*?**
   *Recommendation: yes.* The pictures chosen were graded, and without the grade the stronger sun
   alone reads flatter than they did. If the answer is no, the grade comes out by one flag and
   D-1 stands without it: the owner's page draws that as `levers=-clear-light` does not, so it
   would need one more lever and one more pair of pictures.
2. **Are D-1's shares the light to ship?** *Recommendation: yes.* They are the ones behind the
   pictures the owner chose. They are a look and can be moved later without another ADR, as long
   as D-1.2's inequality holds.
3. **May the grade apply at dusk, in rain and under an overcast, at the exposure that keeps a
   middle grey where it was (D-2.3)?** *Recommendation: yes.* The owner's rulings on those looks
   were about how dark they are, and the middle grey is held. The other way is to draw those three
   looks ungraded, which makes the tone mapping depend on the weather.
4. **May the road lose its slate blue for the photograph's grey (D-3)?** *Recommendation: yes.*
   The cue is the luminance, and that is kept to the last digit.
5. **May the light, the grade and the road's hue stay on at every realistic rung, with only the
   surfaces' variation given up at the last rung (D-4)?** *Recommendation: yes.* The tablet rows
   say what they cost.
6. **May the tarmac's tone stay inside the wear's 4 % clamp, at 3 %, and not the spike's 14 %?**
   *Recommendation: yes.* More would need the gradient cue's arithmetic done again
   (`road-wear.ts`), and that arithmetic was set from a measurement.
7. **Is D-5 the basis for #4682?** *Recommendation: yes.* It is the only design measured so far
   that gives shade to an imported route.
8. **Is the surfaces' variation (D-4) worth 32 MHz of the clock and 0.6 to 0.9 frames a second
   on the tablet?** *Recommendation: yes for now, inside #4639's limit, with a follow-up to make
   it cheaper* (the grass's tone could be worked out at the ground's vertices, not at every
   pixel). If the answer is no, one default (`REALISTIC_SURFACES_DRAWN.variation`) turns it off on
   every rung and D-1 to D-3 keep 1.4 %.

## Consequences

### What this enables

- Every realistic ride, on any route, gets the road's colour, the clear day's light and the
  grade. None of them needs a route known in advance.
- #4682 can build shade on the device without a second ADR.
- A later issue can move a share or the grade's three numbers as a look, inside D-1.2.

### What this costs, stated plainly

- **The realistic world is no longer as bright as the stylised one by construction.** D-9's
  property, that a horizontal surface receives the same light in both worlds, is given up on a
  clear day. A rider who switches worlds mid-comparison sees a brighter, more contrasted one.
- **Thinner haze shows more of the far end of the world.** At sea level the corridor's cut end is
  0.75 faded on a clear day where it was 0.95. That is `world.ts`'s floor, which high routes
  already had, and it is not lowered (D-1.5). The horizon ring and the far ground are drawn as
  they were.
- **The exposure is no longer 1.** It is 1.06 on a clear day and about 1.40 times the weather's
  own share otherwise. `realistic-light.ts` §`REALISTIC_EXPOSURE` stays 1 as the base both
  multiply.
- **The tone mapping is a function this repository builds from three's text.** A three upgrade
  that rewrites AgX stops the renderer's module from loading until the grade is placed again. That
  is the intended failure, and `realistic-look.test.ts` reads every number of the CPU copy of AgX
  back out of three's chunk for the same reason.
- **On the tablet it costs 5.8 to 5.9 % of the graphics chip's clock and 0.6 to 0.9 frames a
  second**, the ladder held, on a town street and on the valley road (validation 0002 Part AH,
  "#4639's rows"). #4639's limit is 10 %. **Most of that is D-4**: with the variation alone taken
  out the clock is 1.4 % over the frame before and the frame rate is the frame's before. The
  page's script time by the clock does not move; per frame it reads 0.08 to 0.12 ms more, the
  same time divided by fewer frames. D-7 question 8 asks whether D-4 is worth that.
- Dusk, rain and overcast frames change a little: more contrast and saturation at the same middle
  grey (D-7 question 3).

## What would make this ADR wrong

- A tablet run on which the grade or the variation costs more than #4639's limit: then the part
  that costs it is switched off by its flag and this ADR is amended to say so.
- A three upgrade whose AgX has no place for a look: then D-2 needs a pass of its own, and a pass
  is what [#4638](https://github.com/openzigs/onyourleft/issues/4638) measured as unaffordable at
  full resolution.
- The owner ruling that the world keeps AgX alone after all (D-7 question 1), or that a weather
  look must not take the grade (D-7 question 3).
- #4682 finding that a window of shade cannot be re-baked without a late frame: then D-5.3 to
  D-5.5 are that issue's to amend, with its measurement.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-24** — **D-4.4's "No texture is sampled" stopped being true**, in
  [#4688](https://github.com/openzigs/onyourleft/issues/4688). The noise the three variations read,
  with the ground's mottle and the paint's fade, comes off one 256 × 256 texture made on the
  device (`apps/web/src/game/surface-noise.ts`), 256 KiB counted inside the realistic world's
  texture memory. The rest of D-4 stands: no draw call is added, and the shares, the tints, the
  bands and the fades are the ones it gives. The patches are of the sizes it gives but for the
  wider of each tone's two, about 79 m of grass where D-4.2 says 77 and about 36 m of tarmac where
  D-4.1 says 37, so that the texture repeats without a seam. *Consequences*' 5.8 to 5.9 % of the
  tablet's graphics clock was read before it and has not been read again.
