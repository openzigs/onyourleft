# Spike 0053: what in a street of houses is dear to draw

- **Date measured**: **2026-12-23**, on a desktop computer. **Nothing was installed, run or
  profiled on the tablet**, and no rider's route was used: every place here is a made-up one
- **Issue**: [#4742](https://github.com/openzigs/onyourleft/issues/4742), under the showcase
  graphics epic [#4637](https://github.com/openzigs/onyourleft/issues/4637). It is way out C of
  [spike 0052](0052-slow-frames-on-one-stretch-of-a-town-ride.md) §6, which left the buildings out
  of a frame as one group and did not look inside them
- **Number**: **0053.** `docs/spikes/` on `origin/main` `532db8f65` holds files up to 0052, and no
  open pull request adds a file under `docs/spikes/` on 2026-12-23, so this takes the next free
  number (`SPIKE001`)
- **Read against**: `main` at `6e3fde396`, the build that was measured. Module and parameter names
  below are that commit's
- **Status of this document**: a **spike write-up**. It records a measurement and decides nothing
  (`docs/agents/conventions.md` §7). **No renderer change is made with it**

> ## ⚠️ The answer in one paragraph
>
> **No waste was found that can be taken out without changing a pixel. Most of what a street of
> houses costs the graphics chip is what the rider sees; how much goes on pixels that something
> nearer then covers is not settled.** On a made-up street with houses close on both sides, the
> buildings are 1.13 ms of a 5.19 ms frame (22 %). Three quarters of that is one program: the mapped
> buildings' facade, which draws 16 % of the picture. Inside it the weathering is 0.30 ms, the rooms
> behind the glass 0.08 ms, and the trims, the window reveals and the overhangs' shadows about
> 0.03 ms each: detail a rider sees, not waste. It reads four textures against the ground's
> thirteen, draws no face turned away from the rider, and has no shadow pass and no second layer.
> **Overdraw is there by count**: a third of the facade's and of the ground's pixels pass the depth
> test and are then covered. **The readings disagree on whether this desktop's chip pays for them**
> (§5): by two of them it does not, by two it does, and then those pixels are about 0.6 ms of the
> frame, more than all five of those details together. One change of order was tried, the buildings
> drawn before the ground: 1 to 4 % less of the chip's time on most streets, a little more on one,
> and **one pixel of one picture in fifteen drawn differently**, so by the issue's rule it is not
> made here (§6); it is now in the scope of
> [#4750](https://github.com/openzigs/onyourleft/issues/4750). What would make the houses cheaper is
> giving up some of what is drawn on them, and none of it is given up (§8).

## 1. What was measured on

| Item | Value |
|---|---|
| The page | The owner's realistic page (`apps/web/browser/realistic-harness.ts`), which rides the product's own renderer. Built with `vite build --config vite.browser.config.ts` and served as files |
| The browser | The pinned Chromium, headless, on the computer's own GPU through ANGLE (not SwiftShader), a 1280 × 800 window at a device pixel ratio of 1.66, so the canvas is 2124 × 1327, within one pixel row of the tablet's |
| The street | `town=richmond`, `footprint-fixtures-testing.ts` §`richmondStreetFixture`: a level road with a lot every 10 m on both sides from 1 000 m, the houses' fronts 12 m from the road's middle, two in three drawn as house models and the third as an extrusion with a facade. **Near** is the rider held at 1 100 m, in the street; **far** is the rider held at 960 m, 40 m before it |
| Day, dusk and snow | `date=2026-06-15` for a clear summer day; `look=dusk` for dusk; `date=2026-01-15&place=nordic` for snow |
| Held | `ladder=0&panel=0&seconds=1&at=…`: the top rung, the ladder held, one frame drawn again and again. A held frame is the same picture every time (read back and compared), so two readings differ only by what was changed |
| The GPU's time for a frame | `EXT_disjoint_timer_query_webgl2`: one `TIME_ELAPSED` query from one animation frame to the next, at the display's 60 frames a second. The median of 120 frames, read twice a load |
| One thing not drawn | A script the page is handed before it loads lets a draw call through or drops it by its program, so one kind of thing can be left out of the frame, or drawn alone. The product's code is not changed |
| Pixels counted | The same script counts, for one group of programs, the pixels that pass the depth test (with the stencil buffer, one count a pixel) and the pixels of the finished picture that are theirs. The first is what a chip that shades in the order it is handed things would shade |
| One part of the facade off | The page's own levers (`realistic/config.ts` §`LEVERS`), which build a term out of the facade's program |

⚠️ **The script and the driver are not committed**, as spike 0052's were not: about 300 lines for
this reading only. The table above is enough to write them again.

⚠️ **A desktop GPU's milliseconds are not the tablet's.** What carries over is the shape: which
part of a frame costs more than another, and by what share.

⚠️ **Two readings of one frame in one load agree to 0.003 ms, when the chip is left alone.** The
same frame read on eight loads gave 5.188 to 5.198 ms. When the computer was busy with other work
the chip changed its clock and the same frame read 1.7 to 4.1 ms; a reading taken then was thrown
away and taken again, and where one could not be taken again the row says so.

## 2. The frame, one part at a time

The street, near, by day: **5.19 ms**, 41 draw calls, 102 062 triangles. With every draw call
dropped the frame still costs 0.30 ms.

| Part | Draw calls | Triangles | Frame without it | It costs | Drawn alone |
|---|--:|--:|--:|--:|--:|
| **Every building, car, hedge and wall** | 14 | 27 468 | 4.07 | **1.13** | |
| The mapped buildings' facade, both programs | 3 | 1 730 | 4.34 | **0.85** | 1.61 |
| … the larger one | 1 | 1 658 | 4.50 | 0.70 | |
| … the smaller one | 2 | 72 | 5.12 | 0.07 | |
| The house models | 1 | 19 707 | 5.08 | 0.12 | 0.54 |
| The parked cars | 1 | 5 002 | 5.18 | 0.01 | |
| The garden hedges and walls, five programs | 9 | 1 029 | 5.17 | 0.02 | |
| The ground | 1 | 6 432 | 4.23 | 0.97 | 1.46 |
| The road | 1 | 898 | 4.23 | 0.96 | 1.05 |
| The sky | 1 | 12 | 4.48 | 0.71 | 0.52 |
| The hills on the horizon | 1 | 192 | 5.18 | 0.02 | 0.25 |
| The trees and shrubs | 7 | 35 782 | 5.05 | 0.15 | |
| The riders and their bicycles, five programs | 7 | 28 704 | 5.02 | 0.17 | |
| Everything else, nine programs | 9 | 2 574 | not read | not read | |

"Drawn alone" is the frame with only that part drawn, less the 0.30 ms of an empty frame.

The first row is the four below it and the two facade rows together; the facade's two programs are
in its row. With the last row the parts come to the frame's 41 draw calls and 102 062 triangles.
**Everything else** is the rocks (one call, 2 400 triangles), six small two-sided pieces of 2 to
26 triangles each, which were not told apart, and two blended ones that write no depth (110
triangles). None of the nine was left out by itself, so none has a cost here.

The ground and the road are two readings, on two loads, and not one row written twice: the frame
without the ground read 4.225 ms against 5.194 ms, and without the road 4.229 ms against 5.191 ms.

- **The buildings are 22 % of the frame, and the facade is three quarters of the buildings.** The
  facade is one extruded building in three on this street. The house models, two in three and
  eleven times the triangles, cost a seventh of what the facade does.
- **Leaving a part out understates it**, because what stood behind it is then drawn. The facade
  costs 1.61 ms drawn alone, the house models 0.54 ms.
- **It is not the triangles and not the draw calls.** The facade is 1 730 triangles in 3 calls.
- **The same street is dearer at dusk, and about the same in snow.** Near: 5.82 ms at dusk, 0.63 ms
  (12 %) over the day's 5.19, and 5.29 ms in snow, 0.10 ms over. From 40 m before it: 4.69 ms by
  day, 5.22 ms at dusk (0.53 ms over) and 4.73 ms in snow. ⚠️ **What the 0.6 ms of dusk goes to was
  not read**: the parts (this section) and the facade's terms (§3) were read by day only, so
  whether any of it is the houses' is not known. It is more than the facade's five terms together.
- **Open road**, for comparison: 5.10 ms on the valley road at 2 550 m, where there are more trees,
  and 5.04 ms on this town's own road at 500 m, before any house. Other made-up streets: 5.15 ms
  (`town=houses`), 5.04 ms (`streets`), 5.23 ms (`city`), 5.78 ms (`mixed` and `commercial`), and
  **6.27 ms on `town=terrace`**, the dearest of the fifteen pictures of §6 and 21 % over this
  street. ⚠️ Its parts were not read. It is rows of houses joined at their side walls on both
  sides, a street unlike the one broken down here, where two houses in three are models, and a
  house costs more as a facade than as a model (§7). So the facade's 0.85 ms and the buildings'
  22 % are one street's figures, and may be low for a street of joined houses (§9).

## 3. Inside the facade's program

One term of the facade built out at a time, against 5.196 ms near and 4.688 ms far.

| Left out | Near | Far | Pixels it changes, near | far |
|---|--:|--:|--:|--:|
| The weathering (#1661): the broken tile, splash, streaks, moss | **0.30** | 0.08 | 316 802 | 21 340 |
| The rooms behind the glass (#1662) | 0.08 | 0.01 | 35 428 | 1 991 |
| The lintels, quoins and string courses (#1663) | 0.03 | not read | 8 848 | 1 825 |
| The window reveals (#1659) | 0.02 | not read | 30 258 | 3 043 |
| The overhangs' shadows (#1658) | 0.03 | not read | 53 606 | 2 184 |
| The winter wreath (#1626), out of season | 0.00 | | 0 | |
| **All of the above** | **0.55** | 0.11 | 366 199 | 23 736 |

The pixel counts are of a picture of 2 822 000. "Not read": the chip's clock moved during those
three readings and they were not taken again.

- **Two thirds of the facade's cost is these terms, and over half of that is the weathering.** Each
  of them is something drawn on the house. What part of it goes on pixels covered afterwards is
  §5's question.
- **The wreath out of season costs nothing: measured.** With it built out of the program the frame
  reads the same (5.199 ms against 5.196). **The roofs' snow and the lit windows of dusk were not
  measured.** That they cost nothing by day in summer is read from the program, where each is, as
  the wreath is, a number it multiplies by, and is not a reading. What the lit windows cost at
  dusk, when they are in season, was not read either (§2).
- **The weathering was already cut once** ([#1735](https://github.com/openzigs/onyourleft/issues/1735)):
  its moss, splash, streaks and drip are each inside a branch that only the pixels they can reach
  take. What every wall and roof pixel still pays is the two noises that break the photograph's
  repeat, and the finer of them fades out only where a pixel covers more than 0.64 m of wall,
  which on this street is almost nowhere.

## 4. Texture reads, layers and hidden faces

- **Texture reads.** The facade's programs have four textures bound: the wall's photograph, its
  relief, the sky's light and the table three.js lights by. The house models and the cars have
  three. The road has six and the ground thirteen. The facade's cost is arithmetic, not reads.
- **Layers.** A held frame draws to the screen and to nothing else: no shadow pass, no depth pass
  before the buildings, no second target. **That is true of a held frame only.** The soft shade
  (`shade-window.ts`) is a window that follows the rider: every 24 m it is drawn again into its own
  targets, one piece a frame, with a box for each building. The page draws it whole on its first
  frame, before anything is timed, so none of that is in these readings (§9). It is read by the
  road, the ground, the pavement and the footway. No building program reads it, or a shadow map.
- **Hidden faces.** Every building, car, hedge and wall is drawn with its back faces culled, so no
  face turned away from the rider reaches the chip's pixel work. What is drawn two-sided is not a
  building: the road, the horizon's hills, the leaf cards and a few small pieces.
- **Mid-frame uploads.** The frame uploads two small textures between draw calls, the rider's
  bones. Skipping them changes the frame by 0.015 ms: they are not a cost.

## 5. Overdraw, counted

Of the picture's 2 818 548 pixels, near, by day:

| Part | Pixels that pass the depth test | Pixels seen | Covered afterwards |
|---|--:|--:|--:|
| The sky | 2 818 548 | 827 447 | 71 % |
| The hills on the horizon | 1 839 168 | 50 308 | 97 % |
| The ground | 762 664 | 521 528 | 32 % |
| The road | 769 889 | 754 892 | 2 % |
| The facade | 684 802 | 453 312 | 34 % |
| The house models | 162 823 | 145 269 | 11 % |
| The parked cars | 22 011 | 19 826 | 10 % |
| The riders and their bicycles | 27 755 | 23 587 | 15 % |

- **About 2.5 pixels pass the depth test for each pixel of the picture.** Three.js draws opaque
  things in the order their materials were made, not nearest first: the sky and the horizon, then
  the hedges, the riders, the road and the ground, then the cars and the buildings, then the trees.
- **A third of the facade's pixels are covered by something drawn after them**, a house or a tree,
  and a third of the ground's are: nearly all of those behind a building (228 592 of 241 136, §6).

⚠️ **Whether this desktop's chip pays for a covered pixel is not settled: the readings disagree.**

| Reading | If covered pixels were free | If they were paid for | Read |
|---|--:|--:|--:|
| The hills left out of the frame (97 % covered; 0.25 ms alone) | about 0.01 ms | up to 0.25 ms | 0.02 ms |
| The nearest building first (§6): 48 888 fewer facade pixels | 0 | 0.06 ms less | 0.001 ms more |
| The buildings before the ground (§6), near, by day | 0 | 0.18 ms less | 0.144 ms less |
| The sky in the frame (71 % covered; 0.52 ms alone) | about 0.15 ms | 0.52 ms | 0.71 ms |

- **The first two say it does not pay, the last two say it does.** The hills are a weak witness:
  theirs is the cheapest program in the frame, vertex colours with no light and no fog, and says
  little of a covered pixel of the ground, which reads thirteen textures.
- **The arithmetic** prices a pixel that passes the depth test at what its part costs in the frame
  (§2) over how many of them there are: the ground 0.97 ms over 762 664, the buildings at the
  facade's 0.85 ms over 684 802. Drawing the buildings first takes 228 592 from the ground, 0.29 ms,
  and gives the buildings 92 949, 0.12 ms: 0.18 ms less.
- **What is at stake, by the same arithmetic**: the facade's 231 490 covered pixels are 0.29 ms and
  the ground's 241 136 are 0.31 ms, **about 0.6 ms of the 5.19 together**. That is more than the five
  terms of §3 (0.55 ms), and would be work whose result is thrown away. If the chip does not pay, it
  is nothing. These readings do not say which, and the tablet's chip was not asked.
- **What the project holds about the tablet's chip today** is the note above `foliageRenderOrder`
  in `three-renderer.ts` ("Why the order is worth setting"): that chip is tile-based and removes
  an opaque program's hidden pixels before it shades them, and a program that may `discard`, as a
  leaf card's does, loses that. By that note the tablet is not a chip that shades in the order it
  is handed things, and the opaque overdraw counted above would cost it little. ⚠️ That is the
  note's statement and **was not measured**, here or for the note.

## 6. One change of order, tried and not made

The mapped buildings' three meshes given a place before the road and the ground
(`renderOrder` of −1 on `MappedBuildingBelt`'s meshes: three lines, built for this reading only).

| Counted, near, by day | As now | Buildings first |
|---|--:|--:|
| Ground pixels that pass the depth test | 762 664 | 534 072 |
| Road pixels | 769 889 | 769 889 |
| Facade pixels | 684 802 | 761 512 |
| House-model pixels | 162 823 | 179 062 |
| Draw calls, triangles | 41, 102 062 | 41, 102 062 |

The ground loses 228 592 pixels and the buildings gain 92 949: the parts of them that the ground,
the cars and the rider used to hide first.

| Picture | As now, ms | Buildings first, ms | Change | Pixels that differ |
|---|--:|--:|--:|--:|
| The street, near, day | 5.194 | 5.050 | −2.8 % | 0 |
| The street, near, dusk | 5.823 | 5.673 | −2.6 % | 0 |
| The street, near, snow | 5.294 | 5.145 | −2.8 % | 0 |
| The street, far, day | 4.689 | 4.573 | −2.5 % | 0 |
| The street, far, dusk | 5.220 | 5.091 | −2.5 % | 0 |
| The street, far, snow | 4.728 | 4.526 | −4.3 % | 0 |
| `town=houses` | 5.146 | 5.085 | −1.2 % | 0 |
| `town=mixed` | 5.777 | 5.623 | −2.7 % | 0 |
| `town=streets` | 5.037 | 4.920 | −2.3 % | 0 |
| `town=commercial` | 5.775 | 5.795 | **+0.3 %** | 0 |
| `town=terrace` | 6.272 | not read | | **4** |
| `town=city` | 5.234 | 5.215, once | | 0 |
| Open road, the valley road | 5.103 | 5.106 | 0.0 % | 0 |
| Open road, the town's own | 5.043 | 5.044 | 0.0 % | 0 |
| `route=village` (no mapped building) | 4.345 | 4.345 | 0.0 % | 0 |

Pixels are counted on the page's picture, 2 125 × 1 328. The four that differ are one pixel of the
canvas, at the foot of a wall where it meets the grass: where a wall and the ground have the same
depth at a pixel, the one drawn later wins, and the order decides which.

**Why it is not made.**

- **It changes a pixel.** One, in one picture of fifteen, where nobody would find it. The issue's
  rule is that a saving which needs a visible change is described for the owner and not made, and
  a count that is not nought is not "nothing changes".
- **It rises on one street** (`commercial`, by 0.02 ms).
- **Why it saves anything here is not settled.** 0.144 ms near, by day, is close to the 0.18 ms it
  would save if this chip paid for covered pixels, and the three pictures with no mapped building,
  where the order changes nothing, move by 0.003 ms at most. But the next reading, and the hills,
  say the chip does not pay (§5). The tablet's chip may give more, nothing, or less.
- Writing the buildings nearest the rider first as well (so a house is drawn before the one
  behind it) took the facade's count from 761 512 to 712 624 and the frame from 5.050 to 5.051 ms:
  nothing.

It is a ready candidate: three lines, and a lever on the realistic page to ride it both ways.
**It is now in the scope of [#4750](https://github.com/openzigs/onyourleft/issues/4750)**, which
was filed for the sky (§7) and since 2026-12-23 covers the order the opaque world is drawn in: the
buildings before the ground, and the sky last, measured apart and together. That issue, and not
this spike or its pull request, is where the question is kept once #4742 closes.

## 7. Found in passing

- **The sky's one draw is 0.71 ms of the 5.19** (14 %), though 71 % of it is covered on this
  street, and more than it costs drawn alone (0.52 ms). It is three.js's scene background: drawn
  first, over the whole picture, with no depth test. That is on every road, not only between
  houses, and is filed as [#4750](https://github.com/openzigs/onyourleft/issues/4750). Whether
  drawing it last would get any of it back was not tried here; #4750 is to measure it.
- **Houses drawn as plain extrusions cost more than as models.** With the US house archetypes
  switched off (`levers=-house-archetypes`) the frame is 5.41 ms, 0.22 ms more: the same houses
  cost more as facades than as models.

## 8. What would make the houses cheaper, for the owner

Each of these takes something a rider sees off the houses. None is made. The figures are the
desktop's, near, and are a share, not a promise for the tablet.

**None of it is being given up.** The maintainer's session of 2026-12-23 keeps every detail of the
houses as it is, the weathering with the rest, so this section leaves no question open and no
issue is filed for it. The table stays as the record of what each detail costs.

| What goes | It gives back | Of the frame | Pixels of the picture it changes |
|---|--:|--:|--:|
| The weathering | 0.30 ms | 5.8 % | 11.2 % |
| The rooms behind the glass | 0.08 ms | 1.5 % | 1.3 % |
| The overhangs' shadows | 0.03 ms | 0.6 % | 1.9 % |
| The lintels, quoins and string courses | 0.03 ms | 0.6 % | 0.3 % |
| The window reveals | 0.02 ms | 0.5 % | 1.1 % |
| All five | 0.55 ms | 10.5 % | 13.0 % |

- The weathering is the only one worth a look by its size. It changes the most pixels, each by
  little: no colour channel moves by more than 27 of 255.
- Giving a term up on a lower rung only, and keeping it on the top one, is the quality ladder's
  question and is not this spike's.
- Pictures of the street with and without each, near and far, were taken for the owner. They are
  not in the repository; the pull request says where they are.

## 9. What is not shown

- **Anything about the tablet.** Its chip may weigh a facade's arithmetic, a texture read or a
  covered pixel differently from a desktop's. No ride was made on it.
- **What covered pixels cost**, on this desktop or on the tablet. §5 counts them, and its readings
  put the facade's and the ground's anywhere from nothing to about 0.6 ms here. A reading that could
  settle it, the hills drawn with the ground's material, was not made.
- **Why the frame is cheaper with the buildings drawn first** (§6), if it is not that, and why the
  sky costs more in a frame than alone (§7): a price for covered pixels explains the 0.52 ms and
  not the rest.
- **Which of the facade's two programs is which surface.** They were told apart by their size.
- **A moving ride.** Every reading is a held frame. Spike 0052 read the moving ride.
- **What the buildings add to the soft shade.** Each is a box in the window drawn again every 24 m
  as the rider moves (§4), and a held frame draws none of it.
- **The far readings of three of the facade's terms** (§3), and the order candidate on two towns
  (§6), where the chip's clock moved.
- **Any street but one, part by part.** The parts of §2, the terms of §3 and the counts of §5 are
  of `town=richmond` only. The other streets have one figure each, the whole frame's, and the
  dearest of them, `town=terrace`, is the one most unlike it (§2).
- **Where dusk's 0.6 ms goes** (§2), and what the roofs' snow and the lit windows cost (§3): the
  first was not read and the other two are read from the program.
- **How the tablet's chip treats a covered pixel.** The note §5 points to says what the project
  holds; nothing here or there measures it.
