# The trainer game and the realistic world

Part of the agent instructions. The root [`CLAUDE.md`](../../CLAUDE.md) is the index; this file
carries §4h and the `apps/web/src/game/` part of the §2 layout tree, moved out of it verbatim on 2026-10-05 so that it is read when it is needed
rather than loaded into every session. **Read it when you work on the trainer game — the simulation, renderer, camera, bicycle, racing line, scenery, terrain, water, settlements, HUD, gradient control, the realistic world — or wonder why it is in `apps/web` and not `apps/mobile`.**

It has the same authority as the root file. Where the text below says "this file" or
"CLAUDE.md", it means the root index and the files under `docs/agents/` together; a bare
"§4c" is found through the topic map in the root.

---

### 4h. Where the trainer game lives, and why it is not `apps/mobile`

[#85](https://github.com/openzigs/onyourleft/issues/85)'s renderer (#91), ghost (#93) and HUD (#94)
are in **`apps/web/src/game/`**. Every one of those issues says `Component: apps/mobile`, so this
paragraph exists to stop that being read as a mistake.

**`apps/mobile/capacitor.config.ts` sets `webDir: '../web/dist'`.** The Android shell wraps
**apps/web's build** — that is #85's own premise, _"the mobile shell wraps the same web build, so
there is exactly one client and a divergence between the two is impossible rather than merely
discouraged"_. So a renderer under `apps/mobile/src` would typecheck, test green, and **never be
copied into the APK**. It would be the false pass `apps/mobile/README.md` §4 warns about, arrived at
from a new direction.

Three things reinforce it. [ADR 0008](../adr/0008-mobile-client-architecture.md) D-1 chose
Capacitor partly _for_ web UI reuse. §2's layout already describes `apps/mobile` as the shell. And
both gates that can verify this work — the accessibility gate (§4e) and the browser gate (§4f) —
run against `apps/web` only; #94 has a WCAG AA contrast criterion, and putting the HUD in
`apps/mobile` would place it outside the one gate built to check exactly that.

⚠️ Those issue bodies **predate `apps/mobile` existing at all**. They were written 2026-09-03 and
#87 created the directory afterwards, so `Component:` there is a planning-time guess rather than a
decision — §8's "read the issue's revision block first" applies.

**The split that does hold is by capability, not by folder.** Computation and UI in `apps/web`;
only what genuinely cannot be web — such as the foreground-service wake lock — behind ports in
`apps/web` with Capacitor implementations in `apps/mobile`, exactly as #39's sensor interface
relates to #40's Web Bluetooth transport.

⚠️ **`apps/mobile` had no importers at all until #85's wiring branch, and that sentence used to
stand here unqualified — a reviewer who remembers it is reading the old file.** Nothing in
`apps/web` reached for #87's Capacitor BLE transport, so the shell shipped a web build that could
not pair with anything on Android. Three things were missing and all three are now there:
`apps/mobile` declared no `exports` (so nothing _could_ import it), nothing implemented
`CapacitorBlePort` against the real `BleClient` (so there was nothing to hand the transport), and
`main.tsx` had no way to tell a WebView from a browser.

**How the choice is made now.** `support/capacitor.ts` asks `Capacitor.isNativePlatform()` — not the
user agent, because a Capacitor WebView _is_ Chrome and reports itself as Chrome, and not
`'Capacitor' in window`, because Capacitor's web build defines that global too. `main.tsx`'s
`buildPlatform` — named `buildRideController` until #284 gave it a second thing to build — is
asynchronous for exactly this: inside the shell it `import()`s
`@onyourleft/mobile` and builds the Capacitor transport; in a browser it never downloads a line of
it. `pnpm run build` shows the split, and `grep -c BleClient` over the entry chunk returns 0.

⚠️ **The Android trainer-control path is WRITTEN and has never driven a trainer**, and this
paragraph used to say "Trainer control now works on Android too" — a reviewer who remembers that
sentence is reading the old file, and [#230](https://github.com/openzigs/onyourleft/issues/230) is
why it was wrong. Nothing downstream of pairing could work, because **pairing itself did not**:
`BleClient.initialize()` was called only from `availability()`, which at the time nothing in
`apps/web` called, so every `discover()` reached `requestDevice()` with the plugin uninitialised.
(⚠️ That last clause was present tense until #284 falsified it: `apps/web/src/support/shell-support.ts`
is `availability()`'s production caller now, and the Devices screen is what reaches it.) #230 fixed that
(`transport.ts`'s `ensureInitialized`), and what is established today is that the **code** is
there: `openCapacitorTrainer` in `apps/web/src/ride/trainer.ts` is the Android counterpart of
`openWebBluetoothTrainer`, `apps/mobile/src/ble/fitness-machine-channel.ts` implements
`packages/sensors/protocol`'s `FitnessMachineChannel` over the plugin, and everything that decides
_what may be written_ — `createTrainerControl`, the bounding, the quantisation, the feature gating
— is the same platform-free code on both, which is #39's promise being kept for the one operation
that writes. What is **not** established is that any of it has reached a trainer: that is
[validation 0002](../validation/0002-android-shell-and-game.md) Parts B–D, and its result tables
are still empty. Write "works on Android" again only when one of them is filled in.

⚠️ **The write is `port.write`, never `port.writeWithoutResponse`, and the wrong one is declared on
the port so the swap is a red test.** `FitnessMachineChannel` warns that an unacknowledged write
_"compiles, satisfies every test in this file, and reintroduces exactly the fire-and-forget failure
the client exists to prevent"_ — so `plugin-port.ts` declares the unsafe sibling, `ble-client.ts`
implements it, nothing calls it, and `fitness-machine-channel.test.ts` asserts it stays uncalled.
The same shape `web-bluetooth/src/gatt.ts` uses for `writeValueWithoutResponse`.

⚠️ **`openCapacitorTrainer` hands this program's `DeviceId` straight to the plugin**, which is
correct only because `transport.ts` mints the one from the other — and its own `Link.pluginId`
comment warns they are "not necessarily" the same. `fitness-machine-channel.test.ts` pins that
assumption, because if it ever breaks the symptom is a control point write addressed to a device the
plugin has never heard of, on the one path that applies physical resistance to somebody.

⚠️ **Letting a trainer go goes through ONE method, and on the one trainer measured nothing it could
send releases anything** ([#372](https://github.com/openzigs/onyourleft/issues/372)). A reviewer
who remembers `stop()` being "the deliberate way to end resistance", **or** PR #442's "a release is
an FTMS Reset", is reading an old file. On the owner's trainer an acknowledged `0x08` Stop kept a grade
(2026-09-19) and an ERG target (2026-09-21), and an acknowledged `0x01` Reset kept the ERG target too
(2026-09-21) — while also revoking control. The owner **accepted end-of-ride retention** on the
condition, measured and met, that the app can take control again. So `TrainerControl.letGo()` in
`packages/sensors/protocol` sends a **Stop** and keeps control, and every release goes through
`ride/controller.ts` §`releaseTrainer` — _End ERG_, the end of a workout, stopping a ride, a game
ride ending by button or by navigating away, and (#3404) a game-ride frame that throws with no
optional mode left to end (`game/ride-fault.ts`; `ride-loop-fault.test.tsx`). What survives from #442 is structural: one release; it
is **not reported as a loss** (no "Control lost", and a workout ends rather than pausing); nothing
takes control back after one; and a refused Stop is reported as **Not released**.
⚠️ **Since [#2348](https://github.com/openzigs/onyourleft/issues/2348) the end of a workout writes the
trainer's floor before its Stop.** A ramp test ended with the machine keeping its top target (373 W on
the simulator) through the Stop, under a spent rider. So a workout's release hands `beginRelease` the
machine's own minimum, written as a `0x05` immediately before the `0x08` on the client's one queue,
unless the session knows the trainer is already at the floor with nothing on the wire. A step-down
the trainer does not confirm is told as `workout/session.ts` §`STEP_DOWN_UNCONFIRMED` on _Not
released_. ⚠️ **Since 2026-12-15 every release does, not only a workout's: the owner reversed the end-of-ride
retention above.** `beginRelease` writes the ease itself on every path — _End ERG_, a game ride ending
by button, by navigating away or by a fault, stopping a ride, Forget, `dispose`, a workout's end —
chosen by what this app last wrote to that device: a `0x11` flat road
after a gradient, the floor after an ERG target (never above it, never above
`workout/session.ts` §`FLOOR_EASE_CEILING`), nothing after nothing. ⚠️ **After a descent the flat road
is the heavier of the two**, so the release first walks up to it on the controller's tick, 2 % a second
by the domain's `limitGradeChange`, and the ride is saved without waiting for it; a gradient or a target
asked for meanwhile goes out once the Stop is answered (`unansweredRelease`), and a target not at all if
the Stop never is: a workout then asks again. So it is behind every release's Stop, not only a walk's. A newer target replaces one that waits (`erg-writer.ts`
§`ErgSink.turn`), and a workout's is dropped by its pause and asked for afresh each second, so a block
that is over sends nothing; one set by hand is not withdrawn by pausing the ride. A walk that cannot go on (the page hidden,
`dispose`, the ride's clock gone with a page that crashed, §`clockStarted`, a step
refused or unanswered) sends the flat road and the Stop at once; one cut off by a lost link or lost
control owes the trainer its Stop (`controller.ts` §`endTheWalkOnALoss`), and the next ride's first
gradient is walked from the lowest grade the trainer may still hold, not from flat (§`heldSinceLoss`,
which `gradient.ts` reads as `startsFrom`). The ease waits about a second
for its answer, and a refused floor is followed by a flat road and a second Stop. One place, so no
way out of a ride can skip it; `controller.test.ts` §"every way a ride or a trainer mode ends leaves
the trainer easy to pedal" reads each from the simulated machine.
⚠️ **Easing a rider DURING a workout is a different command**
([#441](https://github.com/openzigs/onyourleft/issues/441)): this trainer honours `0x05` Set Target
Power to within ±2 W, so a free-ride block, a stalled rider and a paused ride write the machine's own
Supported Power Range **minimum** through the ERG writer — never a Stop — and `ErgSink` stays
`Pick<TrainerControl, 'setTargetPower'>`, which is all that needs. ⚠️ **No test here proves a real
trainer lets go or eases** — every test asserts what is sent. Validation 0002 L5, L7, Part R and
Part S are the hardware steps.

⚠️ **Before any change to a prompt, a schema or the model for the AI bots or the AI pacer, run the
scoring harness** ([#2838](https://github.com/openzigs/onyourleft/issues/2838)), and again after it,
before the owner's tablet ride: `node tools/model-tactics-spike/run-harness.mjs all` from `apps/web`,
on a machine with Ollama on its loopback, or with `--host <ssh host>` for the instance PC. It sends
**the instance's own prompt and request** (`apps/instance/src/analysis/tactics-prompt.ts`,
`pacer-prompt.ts`; it keeps no copy) through the shipped race and the shipped pacer director: six
fixed AI-bot races and one scripted pacer ride, with seeds fixed in the harness only. It prints the
scores, writes them, numbers only, under `apps/web/tools/model-tactics-spike/results/scores/`, and
**exits 1 below a pass mark**. The marks and the reason for each are in `harness/bot-score.ts` and
`harness/pacer-score.ts`; `harness/main.ts` has the commands. It is **not a CI gate**, because CI has
no model: CI runs only its scoring tests, which ride recorded answers (`harness/recorded/`), and a
change to the bots' code or the pacer's rules that moves those scores means recording again. **Run it
three times and take the worst**: a seed fixes the field and each question, but the model's latency
is booked into race time, so two runs ask at different instants and differ (on 2026-11-18 the same
prompt rode the flat race to a 16 s quiet run and to a 73 s one). Compare
timings only between runs on one machine, and score the bots on the instance PC: a machine that
answers a seven-bot call past the race's 8 s limit (the development Mac took 10.6 s on 2026-11-18)
rides the seeded race and fails on late answers.

⚠️ **Before any change to the AI group ride's rules, run the group-ride harness**
([#3309](https://github.com/openzigs/onyourleft/issues/3309)), and again before the owner's tablet
ride: `pnpm run group-ride:harness` from `apps/web` (`node tools/group-ride-harness/run.mjs`;
`-- --rider <name>,… --course <name>,…` rides only those). "The rules" are everything the session
rides: `packages/domain/src/group-ride/` (plan, rotation, no-drop, cues, step), the draft and the
group physics, and `src/game/group-ride/ride-group.ts`. It rides twenty-four scripted riders (`steady`,
`surger`, `gap-opener`, `weak` at 60 %, `absent` for three minutes, `never-presses`, and the owner's
`fixed-power` at 120 W, #3444's `follows-6m`, `follows-12m` and `wanders-15m`, `climb-stop`, three
minutes on a climb, #3405, #3466's `sweep-wheel-6m` and `sweep-wheel-12m`, who take the sweep's
wheel, and #3502's `screen`, who steers by the drawing and the HUD, the steady
efforts `effort-150` to `effort-250`, `presses-holds` and `breaks-away`, #3443's `presses-when-told`,
#3446's `sits-in`, #3760's `brief-stop`, whose stop and start again a case rides twice, and
#3406's `crest-stop`, three minutes just short of a crest)
over three synthetic 6 km courses (flat, hilly, rolling); `told.climb.test.ts` also rides
`presses-when-told` up a 6 km climb with five bots, where a rider waiting to be told once pulled
for its whole length, and **`holds-target.flat.test.ts` rides #3593's road** (one 4 % climb, then
14 km level, at a steady 150 W, 150 W coasting 4 s a minute, and 180 W; `holds-target.ts`) and
holds what the group's speed does on the level after it: its mean, its time under 19 mph, the
most it changes in 10 s, and the ride's average. **Since #3502 it rides the session as the game does**
(`startGroupRideSession`, `stepGroupRideSession`, `pressGroupPullOff`): the rules, the cues and the
drawing, at the game's 0.05 s tick, with **7 bots**, on one seed fixed in the harness. Before #3502 it
rode the rules alone at 0.25 s with 5 bots, and passed every mark while the owner's ride never had a
pull. It prints a score table, numbers only (cohesion, rotations, cues a minute, corrections, time
beyond the draft reach, the average made, the four of the owner's note on the issue, and #3502's six:
role flips a minute, time `off-the-front`, turns out of order, _In line_ against the drawn place,
the longest change after a press, and bots through a rider who holds their place), then each pass
mark with its reason beside it, writes the scores, numbers and seeds only, under
`tools/group-ride-harness/results/` (ignored by git), and **exits 1 below a pass mark**. It needs no
model and no network, so **two runs write the same bytes**, and unlike the model harness **its marks
are a CI gate**: `marks.flat.test.ts`, `marks.hilly.test.ts` and `marks.rolling.test.ts` ride every
marked rider in `pnpm run test`, two minutes of ride a case, because one case a ride at the game's
tick runs past a case's 5 s under coverage. The marks and their reasons are in
`tools/group-ride-harness/marks.ts`; a change that moves a mark on purpose moves it there, in the same
pull request, with the reason. ⚠️ **A ride written red is not yet a gate**: `marks.ts`
§`WRITTEN_RED` lists each ride below its mark on the day #3502 wrote it, with the issue that fixes it;
the command prints it `AWAITS #n` and the tests hold it red, so **the pull request that fixes it must
take its entry off**, and from then it is a gate. `steady-efforts.test.ts` (#3498) rides a steady
180 W and 200 W for 15 minutes of level road and `breaks-away` once: the front had, no bot past them on
it, never `off-the-front`, and one re-seat for a real break.
`sample-rides.rolling.test.ts` (#3593) rides the sample rides of 2026-12-01 from rest over 2 % and
3 % rollers at 22 mph: a steady 180 W and 200 W are never _Ahead_ with no break, the front stays
under the target and 5.5 % after the rider's pull, the line loses its speed to a hill as a rider
does, an attack is still counted, and a drop ride leaves with the rider. A stop on a
climb and one just short of a crest are ridden by `climb-stop` (#3405) and `crest-stop` (#3406).

From the layout tree of CLAUDE.md §2, under `apps/web/`:

```
    src/game/           the trainer game (#85) — the fixed-tick simulation the
                        renderer cannot influence, the road corridor built from
                        #89's profile, the quality ladder for a throttling
                        phone, the scene, and the one file that names three.
                        ⚠️ Since #323 the simulation also keeps the step BEFORE
                        the newest one, and the frame is drawn between the two:
                        20 Hz physics under a 60 fps loop drew each position
                        three times and jumped, and no gate here could see it
                        because every one of them asks where the rider IS.
                        ⚠️ Here rather than in apps/mobile because
                        capacitor.config.ts ships apps/web/dist — see §4h.
                        Since #237 the simulation also advances the bot pacer,
                        on the same fixed step as the rider and through
                        #92's advanceBot rather than a second integrator.
                        Since #2425 (ADR 0066) a SOLO ride drafts the rider
                        behind the pacer and their own ghost: per step,
                        fieldDraftFactors over odometers only (never a drawn
                        place), the ghost as a ghostDistanceAt handed in at
                        setup, never re-simulated; neither the pacer nor the
                        ghost takes a draft from the rider.
                        solo-draft.ts holds the inputs and the 10 % "drafted"
                        share; solo-draft-preference.ts the device
                        switch, whose off is today's ride to the bit. Never in
                        a room (the room's k) or a lap race (ADR 0061 D-4)
    src/game/camera.ts  the chase camera as ONE composition (#424) — height,
                        distance behind, look-ahead and lens, which were four
                        constants in two files with four gates stated against
                        them. ⚠️ **The law in its header is the thing to read
                        before moving any of them**: the rider's share of the
                        frame and the point at which roadside scenery enters
                        it both depend on the camera through the one product
                        `B · tan(fov / 2)`, so #355's "verge in shot level with
                        the rider" and #424's "rider prominent" are one dial
                        and cannot both be had — 20.6 % of the owner's tablet
                        is the most the first leaves the second. The lens is
                        70° because that is what holds #355's 72 % near-field
                        bound with the camera 4.5 m back; it is solved, not
                        chosen. ⚠️ Since #423 the lens is also a function of
                        the FRAME: the world is full-bleed, and a fixed
                        vertical angle on an upright phone is a 36° slot.
                        ⚠️ The camera pitches with the ROAD — both the eye and
                        the look-at ride the corridor's own heights — so a
                        pacer 50 m ahead stays put on a 20 % hill where a level
                        gaze put it behind the rider's back. Since #783
                        `projectToFrame` restates the renderer's camera
                        without `three`, for the names below. ⚠️ Since #1994
                        it LOOKS AT THE ROAD through a bend (`scene.ts`
                        §`cameraPose`: up to 25 m up the route, nearer where
                        that would push the rider past 20° off the axis) from
                        the eye it always had (but a Delivery round moves it off a parked car, #2396,
                        `delivery/camera-clear.ts`), so in a bend the pose's x/z are
                        not the rider; `GameView` damps its heading
                        (`dampedHeading`, frame-rate independent, slower under
                        reduced motion); `chase-camera-bend.test.ts` rides it
    src/game/name-tags.ts
                        other riders' names on the road (#783): DOM laid over
                        the world, so no draw call and no triangle in either
                        world. Only `RiderMarker.label` — a race room's public
                        name, or the followed rider's seat — and no figure.
                        ⚠️ Only over riders the realistic world draws too
                        (`rider-detail.ts`'s rule), within 60 m, at most
                        8, the followed rider's first and a name that would
                        cover another left out. `game.browser.spec.ts` §"#783"
                        holds a name over the rider the renderer drew
    src/game/rider-detail.ts
                        which two other riders wear the realistic body in the
                        realistic world, held from frame to frame (#5003): kept
                        until another in view has been clearly nearer for 4 s,
                        and dissolved from one body to the other, never in one
                        frame. ⚠️ By `RiderMarker.who`: a new kind of other
                        rider must say who it is or it flicks.
                        `rider-detail-rides.test.ts` rides a group and a race
    src/game/bicycle.ts the rider, as a bicycle and somebody on it (#349) — the
                        parts as numbers rather than an asset, the two-bone knee
                        that puts each foot on its own pedal, and the one rule
                        that decides whether the RIDER's cranks turn: they turn
                        exactly when the HUD shows a cadence number, at exactly
                        that number. ⚠️ **Since #546 that rule has ONE exception,
                        the owner's, and a reviewer who remembers it without one
                        is reading the old file**: in a bend tight enough that
                        the inside pedal would strike the road (about 31° of
                        BICYCLE lean, computed from this file's own pedal —
                        `PEDAL_STRIKE_LEAN_RADIANS`), every rider's cranks, the
                        rider's own included, are DRAWN parked with the outside
                        pedal down (`drawnCrankAngle`). The HUD and
                        `advanceCrank` are unchanged, and the cranks come back
                        to the integrated angle after the bend. ⚠️ And since
                        #546 the body is not merged into the bicycle: the upper
                        body is its own mesh, held back toward upright about the
                        hips (`bicycleRoll`), so the BICYCLE leans a few per cent
                        more than `tan φ = v²/(g·R)` and the pair's centre of
                        mass leans exactly that. ⚠️ It names no model, no pack and no licence —
                        `ASSETS.toml` gains no row, and ADR 0022 D-1's "one CC0
                        source" is untouched, because there is no CC0 rigged
                        cyclist to download and a pedalling clip would have had
                        to be authored. ⚠️ **Since ADR 0026 (#431) D-1's "one
                        CC0 source" is superseded, and a reviewer who remembers
                        it as the reason there is no rider asset is reading the
                        old file**: a realistic rider — a MakeHuman CC0 body on
                        a CC0 or verified CC-BY-4.0 bicycle (#369) — is ADR 0026
                        D-12's fourth layer, and is posed from THIS file's crank
                        angle, so the cadence rule above binds it unchanged.
                        ⚠️ **Since #369 the BICYCLE is a race bike and is still
                        nobody's asset**, and the search that settled it is
                        written out in the file's own header so it is not run a
                        third time: ten sources on 2026-09-22, of which six hold
                        no bicycle at all, OpenGameArt's two are `CC-BY 3.0`
                        (which `ASSET004` fails closed and ADR 0023 admits only
                        at 4.0), and Sketchfab — whose "CC Attribution" **is**
                        `CC-BY-4.0`, read from the grant — holds exactly one CC0
                        bicycle in its whole downloadable corpus, a museum scan
                        of a wooden velocipede. ⚠️ And its downloads answer
                        `401` without an account, so ADR 0026 D-5's input digest
                        cannot be taken for any of them. What landed instead is
                        #369's own named answer: a drop bar from one number,
                        `BAR_BEND_RADIUS`, with `HAND_POSITIONS` a point ON it
                        per `RidingPosition` — because the hands used to be two
                        constants here and the drops four literals in
                        `three-renderer.ts`, 50 mm apart, with every gate green.
                        ⚠️ The stylised world's budget is DRAW CALLS rather
                        than triangles (#240 NFR-2), and the bar leaves that
                        at six; the realistic world's is triangles, and the
                        bar costs 96 of its 12 000. ⚠️ **#546 spent one**: the
                        riders are FOUR instanced meshes since then, not three,
                        because the upper body rolls against the bicycle —
                        `game.browser.spec.ts` §`SCENE_DRAW_CALLS` is 9 —
                        11 since #966, which drew the start gate and its
                        wordmark board in the stylised world too.
                        ⚠️ **Since #368 the bot and the ghost
                        DO get one, and a reviewer who remembers "the bot and
                        the ghost deliberately do NOT get one: three
                        silhouettes beat three bicycles in three colours" is
                        reading the old file.** That note is REPLACED rather
                        than deleted, because it was an argument: all three are
                        instanced into the same three meshes, so the two
                        solids' draw calls are gone and the scenery-free scene
                        costs 5 rather than 6. What tells them apart is a
                        per-instance TINT on the shared palette, which is
                        colour alone and is a weaker position than the old one
                        — the distances it was checked at are validation 0002
                        Part N. `simulatedCrankAngle` turns the other two's
                        cranks from their own ODOMETER at a fixed gear, which
                        is neither a reading nor a rate anybody invented.
                        ⚠️ **Since #625 the realistic body MOVES** — pelvis
                        roll, trunk rock, a head held level, ankling
                        (`riderMotion`, amplitudes cited) — only while the
                        marker's `pedalling` says a reading turns the cranks,
                        and a breath on the RIDE's clock (`rideSeconds`), so a
                        held ride holds it. The stylised rider does not move
                        ⚠️ **Since #1999 it is not always on the hoods**:
                        `riderJoints` takes a `RiderStance` (hips, shoulders,
                        hands, elbows) per `DrawnPosture` — the tops, the
                        hoods, the drops, the aero tuck, or out of the saddle
                        — and `riderMotion` scales the rock by effort and
                        rocks a standing rider's bicycle. Absent a stance it
                        is the hoods. Exaggerated on the owner's rulings of
                        2026-11-03 and 2026-11-04 so they read from the chase
                        camera: the back 64° on the tops, 58° on the hoods,
                        22° in the drops and 12° tucked, the head turned down
                        or up (`headPitch`), a 6° trunk rock and the elbows
                        swinging out with each downstroke (`RiderMotion.elbow`).
                        ⚠️ **The grip is where the drawn HAND's middle goes,
                        not the wrist** (2026-11-04, "Fix hands on bars
                        first"): `RealisticRiderBelt` measures each hand off
                        the body's rest pose and solves the forearm and hand
                        as one segment to the grip, across the bar as well as
                        along it. The wrist on the grip had left the hand on
                        the hips. Each elbow bends down and back
                        (`elbowOut`, `elbowBack`), never out to the side. The
                        minimums are held by tests on the real body.
                        ⚠️ **PR #2116's second pass** ("Fix again first"):
                        the bar is 7 cm lower (`HEAD_TUBE_TOP_Y` 0.89 m), so
                        every grip is under the hips, and the brake hood the
                        hoods' hand holds is drawn (`bar hood ±1`, a box).
                        The wrist bends the hand down round the drop
                        (`wristDown`), the head lifts to look up the road in
                        the drops and the tuck so the helmet faces the camera
                        (half of `headPitch` at `neck01`), and a standing
                        rider's elbows do not swing out.
                        ⚠️ **PR #2116's third pass** ("Third pass on the
                        arms"): the left/right difference was the elbow swing,
                        12°–18° ADDED to each position's turn out (the drops'
                        12° went to 30° on the left's downstroke, the right's
                        clamped in) — the model and the pose are mirror images
                        at rest. `RiderMotion.elbow` is now a SHARE of the
                        position's own turn (`ELBOW_SWING_SHARE`). The hoods'
                        back is 58° and the standing one 63°
                        (`STANDING_BACK_DEGREES`), so the elbow opens from
                        109° to 150°; the tops' hands are beside the stem
                        (`TOPS_GRIP_ACROSS` 0.09 m), elbows out; and each hand
                        lies on its own line in the bicycle's frame
                        (`handDown`, which replaces `wristDown`), so the
                        drops' fingers lie forward round the bend.
    src/game/posture.ts which position each realistic rider is DRAWN in (#1999,
                        the owner's ruling of 2026-11-02): standing on a climb
                        (under 65 rpm with 300 W, or over 7 %), the aero tuck
                        for a hard seated effort on flat or rolling ground
                        (over 280 W and 90 rpm within ±3 %, at any speed — the
                        ruling of 2026-11-04, chosen figures), the drops when
                        fast, the tops when easy or coasting, else the hoods —
                        each with a gentler threshold to keep it, a 0.75 s
                        dwell before a change, and a 0.8 s eased move from
                        wherever the body is. On the RIDE's clock, from
                        `RiderMarker.riding` (`scene.ts` §`ridingOf`), whose
                        speed is each rider's OWN — never the drawn speed,
                        which runs 15 % over it giving a bend's lag back. ⚠️
                        **Drawn only**: the drag area follows the rider's own
                        `RidingPosition`, never this. The realistic belt holds
                        one tracker per body slot; the stylised rider is one
                        merged posture and does not change
    src/game/bend-easing.ts
                        the drawn rider eases off for a sharp bend (#1998, the
                        owner's ruling of 2026-11-02): each rider is DRAWN at
                        its odometer less a lag, at a speed whose lean on the
                        line is at most 25°, braking at 3 m/s² and picking up
                        at 1 m/s², and the lag is given back after the bend at
                        up to 15 % over the rider's speed. ⚠️ Since #2422 the
                        line it eases on is `drawn-line.ts`' (below), not
                        `racingLine`, wherever it eases. ⚠️ **A drawing,
                        never physics**: the simulation, the trainer's grade,
                        recording, the HUD, the ghost's replay and the pacer's
                        gap stay on the odometer, and `bend-easing.test.ts`
                        holds a ride's distance, speed and grades identical
                        eased or not. Stateless — the lag a rider holding this
                        speed would have here — so a pacer or ghost level with
                        the rider AT THEIR SPEED is drawn level. ⚠️ Since
                        #2427 riders at different speeds are drawn in their
                        odometers' order (ADR 0038 D-3.4): `scene.ts`
                        §`inOdometerOrder` keeps each a quarter of its
                        odometer gap from the next, out from the rider, who
                        is never moved (`drawn-order.test.ts`). Without it a
                        faster rider just ahead, lagging more, was drawn up
                        to 30 m behind the one it shelters. ⚠️ Not in a
                        group ride, a Delivery round or a lap race
                        (`scene.ts` §`easingLine`), where the drawn place is
                        where the game meets the rider; there #546's 38.7° cap
                        and its parked cranks still bind.
                        `SceneInput.uneased` is the control
    src/game/drawn-line.ts
                        the path an ordinary ride's riders are drawn along and
                        its camera follows (#2422, after the owner's tablet
                        ride of 2026-11-10 through a recorded route's 90°
                        junction: slowed too much, leant too far, snapped round
                        on the wrong line, camera jerked). Three causes,
                        measured: `racingLine` is solved on the route's own
                        samples but the rider was drawn on the smoothed road,
                        3.5 m inside a one-vertex corner, so the drawn path was
                        far tighter than the curvature the lean read and folded
                        where GPS wandered; the drawn rider was paced by the
                        ROUTE, so it crossed a corner's shorter path at 42 % of
                        its speed over the ground (5–33 % through a jittered
                        junction); and lean, speed limit and facing read three
                        different curves. Now: `racing-line.ts`
                        §`drawnRoadLine` solves the line on the DRAWN road; a
                        chord-length cubic spline through its points is the
                        path, held inside the line's limit every metre between
                        samples; a rider at odometer `d` is drawn at the
                        path's length averaged over 60 m either side
                        (`DRAWN_PACE_WINDOW_METRES`); and `drawnLine` is a
                        `RacingLine` whose curvature is the path's times that
                        pace squared, so `leanAt` and `easedPlace` read
                        `v²/(g·r)` of what is drawn. The camera's eye stands
                        ON the path behind the rider, held in from the kerb
                        past 2 m (`scene.ts` §`eyeOnDrawnPath`), and looks at
                        the path ahead. `drawn-line.test.ts` rides 200 jittered
                        junctions (1–5 m, one or two vertices) and the
                        planner's corner at 25–45 km/h frame by frame: floor
                        on the speed over the ground, lean ≤ 25°, the rider's
                        and the camera's turn rate and its change, on the road.
                        ⚠️ **Not in a group ride, a Delivery round or a lap
                        race, nor with `uneased`** (`scene.ts`
                        §`easingLine`): those draw
                        `racingLine` beside the road as before, and a lap
                        race's frame is held identical to the `uneased` one.
                        ⚠️ **Heights are read where a rider is DRAWN**
                        (`drawnPlaceOf`, `scene.ts` §`drawnHeight`): read at
                        the odometer a rider floated 0.3 m over a climbing
                        junction. ⚠️ **Built while the rider chooses**
                        (`GameView.tsx` §`DRAWN_LINE_WARM_DELAY_MS`), about
                        0.17 s on a 100 km route, not in the first frame.
                        ⚠️ **A drawing**: the trainer's grade stays on the
                        odometer (`draft-cannot-reach-trainer.test.tsx`)
    src/game/racing-line.ts
                        the line each rider rides through a bend, and the lean
                        (#499) — the least PEAK curvature inside the
                        carriageway, 0.6 m in from each edge, and
                        `tan φ = v² / (g·R)` from THAT line and the rider's own
                        speed, capped at 38.7° as a drawing decision. ⚠️ **The
                        line is how a rider is DRAWN, never how far they rode**:
                        distance, the trainer's grade, the ghost, the pacer's
                        gap and "To go" stay on the centreline, and
                        `line-on-the-road.test.ts` holds a trainer's grades
                        through a hairpin identical with and without it. ⚠️ Its
                        header records three objectives that were tried and why
                        each lost — the sum of squared curvature rides a hairpin
                        round its OUTSIDE, and the second difference (#499's own
                        elastic band) cuts inside and comes out more curved than
                        the centreline. `scene.ts` §`lateralOf` is where two
                        level riders are kept apart, and the camera follows the
                        rider across the road without rolling. ⚠️ **Since #546
                        a straight is ridden on the RIGHT, not on the centre
                        line**, and a reviewer who remembers the line settling
                        to offset nought is reading the old file: the owner
                        ruled a CLOSED road (the whole width through a bend), the
                        right-hand side "for now" (`ROAD_SIDE`, one constant,
                        and the road's normal is the rider's RIGHT, which the
                        browser gate reads back), a LATE
                        apex (`LATE_APEX_GAIN`), and a roll rate bounded per
                        SECOND as well as per metre (60°/s). `leanAt` is the
                        COMBINED lean; `bicycle.ts` §`bicycleRoll` splits it.
                        ⚠️ **Since #583 that normal is the MAP's right as well
                        as the screen's**, and a reviewer who remembers "the
                        corridor is a mirror of the map in a right-handed
                        renderer" here is reading the old file: it was, and
                        every route was drawn mirror-imaged — a right-hand bend
                        on the map turned LEFT on the screen, against the
                        HUD's north-up plan. `terrain.ts` §`localGroundPosition`
                        puts east on `−x` now. `ROAD_SIDE` did not move; the
                        tests that named a map-right bend "the normal's
                        negative side" did, and a test that measured the old
                        drawing now rides the MIRRORED fixture
                        (`route-fixtures-testing.ts`' `hand`), which reproduces
                        its digests to the digit. ⚠️ **Since #1995 a rider
                        FACES the line, not the road**: `RiderMarker.headingX`
                        points from the rear wheel to the front wheel
                        (`facingAt`, `lineSlopeAt`'s chord), held to 12° off
                        the road under the bicycle (`facingTurn`), so a rider
                        crossing it no longer slides sideways. No step at the
                        edge hold, nor since #2017 where a bot or ghost crosses
                        a corridor point (the rider never does): held off the
                        corridor SEGMENT's heading, which steps there, it
                        turned up to 7° in 2 cm. Measure across the road
                        with the road's normal, never a marker's heading
    src/game/late-frames.ts
                        when a realistic ride steps down for STUTTERING (#4933)
                        and when it is given a rung back: 15 late of the last
                        300 drawn frames, all through the window, beside
                        `quality.ts`' run of slow frames; a minute of smooth
                        riding before a climb, a rough window taking its time
                        off and not starting it again (the loop is 1 % late in
                        bursts), doubled when a climb does not hold. The
                        header has the recorded tablet runs the figures came
                        from. ⚠️ Realistic rungs only, and it never leaves
                        realism. The first rung down gives up sharpness and
                        nothing that stands beside the road, from whatever
                        scale the device started at (`quality.ts` §`deviceRung`).
                        ⚠️ **On the Central Park loop the realistic world is
                        drawn at a steady 30** (#5006), or its rung's own cap
                        where that is lower: a property of the built-in route,
                        one entry in `presets/presets.ts` §`STEADY_PRESETS`.
                        Not in the stylised world, a lap race, a round or a
                        capture (`GameView.tsx` §`heldRate`); what the ladder
                        is then told is `frame-pacer.ts` "A ride held below its
                        rung"
    src/game/contact-shadow.ts
                        where each rider's contact shadow lies (#426) — thrown
                        from `world.ts`'s ONE sun, never a second light
                        direction, and who casts one at all. ⚠️ **The ghost
                        does not**, on purpose: a bicycle with no shadow reads
                        as "not really here", which is #93's at-a-glance
                        criterion. `three-renderer.ts` §`ContactShadowBelt`
                        draws them as one instanced transparent call, ON the
                        road rather than received by it, because the road is
                        unlit and has no shadow lookup at all. A real shadow
                        map for the riders is `quality.ts`
                        §`RIDER_SHADOW_MAP_RUNG`: above the ladder, and ⚠️
                        **since #547 the rung every STYLISED ride starts on**
                        — the owner's *"use bike shaped shadow over blob"*
                        after validation 0002 Part T. A reviewer who remembers
                        "off unless a device asks" is reading the old file: a
                        device now stores `oyl.game.riderShadowMap = off` to
                        not get it. The blob is the FALLBACK — every rung after
                        the first step down (`keepsShadowMap`'s latch is
                        unchanged), and a device that turned the map off.
                        ⚠️ **Since #626 NOT the realistic world**, which casts
                        a bike-shaped silhouette on the same rungs instead
                        (`rider-silhouette.ts`, `three-renderer.ts`
                        §`RiderSilhouetteBelt`): the rider's side view made
                        once, thrown along the sun each frame by a shader whose
                        TypeScript twin is `silhouetteCoverage`, and which the
                        browser gate holds to that twin. Since #4644 as soft
                        and as dark as the trees' shade beside it, and lost
                        inside that shade, with a contact under the tyres
                        whatever the light. Since #4877 there are two
                        pictures: at dusk under an open sky the second is
                        cast, whose edge is firm (`DUSK_RIM`), because the
                        day's softness under a sun that low takes most of the
                        shadow the owner approved. ⚠️ **The ghost casts no MAP shadow
                        either**, and did until #547: it shares the rider's
                        meshes, so `three-renderer.ts` §`RiderBelt` hands the
                        pass the casters only, by this file's table. The ride's
                        opening stall (a 4 950 ms GPU frame on the tablet) is
                        paid in `three-renderer.ts` §`prepare`, which draws the
                        first frame into one pixel before any is shown. Part
                        T5 (20 minutes with the map on) is still owed.
                        ⚠️ **Since #2663 the realistic world's arrival is
                        prepared too**: `GameView` prepares the view again
                        when it hands it the realistic rung and draws nothing
                        until that settles, because drawn at once the swap's
                        first frame built every realistic program in a lap
                        race's countdown (`realistic-arrival-wiring.test.tsx`).
                        ⚠️ **Since #620 its sun projection is SHARED**:
                        `sunThrowPerMetre` is the one place `world.ts`'s sun
                        becomes a shadow on the ground, and the scenery's
                        blobs read it too rather than a copy
    src/game/ground-blob.ts
                        where the realistic scenery darkens the ground it
                        stands on (#620) — a soft blob under every tree,
                        shrub, rock and structure the realistic world draws
                        as a mesh, thrown from the ONE sun through
                        `contact-shadow.ts` §`sunThrowPerMetre`, lying on the
                        landform TRIANGLE under its middle
                        (`groundUnderBlob`, the triangles the renderer draws;
                        where a hairpin's two sheets overlap, the one nearest
                        the caster's foot, and a middle thrown over the road
                        lies in the foot's plane rather than being dropped),
                        and clipped at the road's edge by two half-planes, one
                        per stretch of road in reach (`roadClip`; a third
                        folds into one of them), fading out TOWARDS a plane as
                        far as the road bends away from it (`CLIP_FADE_BEND`,
                        #4876): inside a bend a plane runs metres short of the
                        kerb, and a blob cut there was a straight line across
                        the verge. ⚠️ **What gates the clip is
                        two things, and the unit test alone is not one of
                        them**: `ground-blob.test.ts` holds `roadClip`'s
                        planes through `keptByRoadClip`, a TypeScript twin of
                        the GLSL; the SHIPPED shader is held by
                        `game.browser.spec.ts` §"#620", which forces a plane
                        through a blob's middle in the harness and reads one
                        half dark and the other not, with a no-op control
                        (`game-harness.ts` §`groundBlobClip`). #686's review
                        inverted the shader's offset and dropped its planes
                        with every gate green before that. `three-renderer.ts` §`GroundBlobBelt` draws
                        them: ONE draw call, two triangles a blob, no texture,
                        no shadow state, realistic rungs only, at most
                        `realistic-budget.ts` §`REALISTIC_GROUND_BLOBS` (62) —
                        counted in the frame's triangles. ⚠️ **A blob is
                        blended over the ENCODED pixel** (three tone-maps and
                        encodes inside each material's shader), so its 0.3
                        takes 0.3 off the displayed ground, and the browser
                        gate holds that from both sides. ⚠️ The furthest tree
                        with a blob FADES it toward the next tree back: #617's
                        hand-over measured it popping on in one frame
    src/game/terrain.ts the road as geometry (#91), and since #242 as a road: two
                        edge lines and a broken centre line built into the same
                        vertex buffer, and a surface tinted by signed gradient.
                        The dash grid is in ROUTE distance, which is what stops
                        it varying with a route's own grid or crawling as the
                        rider moves. ⚠️ Since #323 a centreline point's
                        POSITION is interpolated between two route samples
                        rather than rounded to the nearer — it used to freeze
                        the whole world for a grid cell and then jump one — and
                        the phase correction that rounding needed is gone with
                        it. A reviewer who remembers `writeCentreLine` carrying
                        one is reading the old file. ⚠️ Since #543 the road is
                        DRAWN rather than traced: a point is the exact mean of
                        the route over 10 m either side, and from 60 m behind
                        the rider to 150 m ahead the corridor steps every ~2 m
                        rather than every grid point, because a planner's GPX
                        turns 25° to 45° a sample and drew as straights meeting
                        at corners. A point's route distance, height (but
                        see #4986, below) and
                        gradient are still the centreline's; how far the
                        corridor reaches is still the grid's, which is why the
                        arrangement digest did not move; and the ground beside
                        it has ~2.8× the rows, which is why `landform.ts`
                        §`foldReach` reads its fold per pair of rows rather
                        than per row: the rows are no longer evenly spaced.
                        Since #4789 the row where the two spacings meet shares
                        the bend between its two quads (§`ribbonNormals`), so
                        the ground inside a bend no longer opens there for a
                        few frames (`scenery-blinks.test.ts`), except on bends
                        of about 17 m and 14 m radius, the tightest measured,
                        and under one item inside a 28 m bend (#4841, #4863,
                        its comment: the counts, and what a cure would cost).
                        ⚠️ Since #4982 the points of a road that WINDS (over
                        270° of turning in view, §`windsAlong`) stand at whole
                        grid steps of the route instead of sliding with the
                        rider, so the ground beside it stands still for ten
                        metres at a time: sliding, it rose and fell every metre
                        where one bend's ground lies over the next.
                        `ground-stands-still.test.ts`. A noisy recorded track
                        can count as winding. ⚠️ Since #4989 in a group ride, a
                        Delivery round and a lap race too, whose riders are laid
                        across the piece of road under them and would turn by up
                        to 8° at once as one gave way to the next: they, their
                        camera and what stands on the road are placed on points
                        that still slide (`RoadCorridor.ridden`). Read
                        §`riddenRoad`, never `centre`, for anything that moves
                        along the road. ⚠️ Since #4990 what stands on the road
                        in a round or a race, a cone or a puddle, is placed by
                        §`roadPlaceAt`, whose heading is eased from one piece of
                        road to the next: laid across the piece under it, a cone
                        jumped sideways, up to 0.32 m, as the pieces slid by
                        (`standing-pieces.test.ts`). ⚠️ Since #4992 so is a bot
                        or another rider, by §`roadHeadingAt`: one gaining on
                        the rider jumped the same way. The rider is not: they
                        are where the camera has them. ⚠️ Where the
                        points stand still, the corridor's ends are
                        up to half a step off the view's own (`offView`): share
                        nothing out by how far a corridor reaches without it.
                        `unsmoothed` is the control. ⚠️ **Since #583 `x` is
                        WEST** (`localGroundPosition`): north `+z`, up `+y`,
                        east `−x`, which is what a right-handed renderer needs
                        for a map to be drawn as a map rather than its mirror.
                        Anything written in the compass follows the projection
                        — `world.ts`'s sun negates its east component, and is
                        named 225° where it was 135°: the same light, which
                        under the mirror stood in the south-west — and
                        nothing measured along the road can move, because none
                        of it is read off `x`. ⚠️ **Since #1996 a road ridden
                        twice is drawn once**: `RoadCorridor.retraced` marks
                        the points of the pass further from where the camera
                        looks (§`retracedRows`: within half a road of another
                        pass, along it, much further apart along the road than
                        across), and their road quads and marks are folded to
                        nothing in a fresh index list. A point where the road
                        doubles back keeps the arriving normal
                        (§`ribbonNormals`). `out-and-back.test.ts` holds it on
                        `route-fixtures-testing.ts` §`outAndBackRoute`, which
                        the realistic page rides as `route=out-and-back`
                        ⚠️ **Since #4986 the road's height is
                        §`drawnElevationAt`, not `elevationAt`**, for anything
                        that stands on it or beside it: on a climb the two legs
                        of a corner of 115° or more are drawn level with each
                        other until they are clear, then go back to the route's
                        heights over 40 m, because the later one lay over the
                        road being ridden. Where they are clear within 30 m
                        (up to about 164°) both legs are drawn whole from 150 m
                        before the turn, so the road is always under the rider,
                        the later one 5 mm lower so that the two do not flicker.
                        The height is a function of the route, never
                        of the rider. The grade, the trainer and the figures
                        read `elevationAt`. A turnaround's hidden leg stays
                        hidden until its verge is clear of the other's road.
                        `drawn-elevation.test.ts` names every reader of the
                        route's own height, and `road-uncovered.test.ts` holds
                        that neither leg covers the other.
                        ⚠️ Since #4703 the page also rides a turnaround AT ONE
                        POINT, §`reversalRoute`, as `route=reversal`, with
                        `turn=` for the whole degrees (90 to 179, 172 if left
                        out) and a minus sign for the left: an out-and-back
                        turns round a loop and hides what one point shows.
                        `turn` without that road is refused
    src/game/world.ts   the ground, the sky and the depth cue (#241), and since
                        #286 the one light direction — the two axes a route is
                        read on, the one number that is physics rather than
                        choice, the sun's elevation band and the intensity that
                        is solved rather than written down, and the provenance
                        of every other one. Pure, so the renderer stays the
                        only file that names three
    src/game/ride-sky.ts
                        an ordinary ride's light and weather (#3281): clear,
                        overcast, rain, dusk or *Surprise me* (seeded by the
                        route and the start), chosen in the setup and kept on
                        the device. The ride puts it on `SceneFrame.weather`
                        (absent in clear daylight, so the frame is today's);
                        `weather-look.ts` draws it as a Delivery level's is,
                        in both worlds, for no call and no triangle but rain's
                        streaks, the belt's one call (PR #3409, which also
                        darkened the cloud, softened its shadows and wet the
                        road). A round's own weather wins. ⚠️ Its rain keeps
                        the haze: the 40 m reveal is Delivery's alone
    src/game/scatter.ts where the scenery goes, what kind it is and — since
                        #367 — which of that kind's shapes it wears (#243) — a
                        seeded, stateless hash of where you are rather than a
                        walk forward, the three places a route is read as, the
                        verge that keeps a tree out of the carriageway, and the
                        budget that thins the far view instead of truncating
                        it. ⚠️ It PLACES and draws nothing; #244 draws it, so
                        SceneFrame.scatter ships unread until then. ⚠️ Since
                        #351 the density of the FOREGROUND is a measured
                        property rather than a taste — #348 tuned four of these
                        constants in one change and emptied the world, and
                        every gate here stayed green, so scatter.test.ts §"#351"
                        counts what stands in the nearest 60 m. ⚠️ Since
                        #341 NOTHING here changed and that is the point: the
                        models replaced the shapes only, and
                        arrangement-unchanged.test.ts pins a route's whole
                        arrangement to a digest taken on main before the swap.
                        ⚠️ **#348 is the one change that moved that digest on
                        purpose**, and a reviewer who reads the line above as
                        "the arrangement never changes" is reading it too
                        strongly: the grid doubled to 20 m, a band became a
                        DEPTH rather than also a position along the road, the
                        verge went back to 6 m, and a clustering field leaves
                        stretches of road bare. The budget did not move and
                        must not. ⚠️ **#583 kept that digest by MIRRORING
                        THE TEST FIXTURE**, and a reviewer who reads that as
                        "a real route draws as it did" is reading it too
                        strongly: the world stopped being a mirror of its
                        map, so on a real route scenery keeps its screen side
                        while every bend turns the other way, the
                        inside-of-bend limits land on the other side, and the
                        owner's routes do not look identical — the fixture
                        left bending east gives 6 954 natural items where
                        main gave 6 952. Since #348 the file also caps how far
                        scenery may stand from a BENDING road — without it a
                        band this deep folds through the inside of a hairpin
                        and stands in the carriageway, which the committed
                        code did at radii under about 12 m. ⚠️ Since #353 the
                        band is 15 m rather than 25 m, and the measurement that
                        change produced is the one to read before tuning
                        anything here: SCATTER_BAND_METRES moves scenery
                        SIDEWAYS and moves no density figure at all — supply a
                        frame, frames over budget, items in the nearest 60 m
                        and the digest's 1 120 distinct places are identical at
                        band depths of 25, 22, 20, 18, 16, 15, 14 and 12. #353's
                        own body predicts the opposite. Density lives in
                        SCATTER_CELL_METRES and the clustering pair, and
                        MINIMUM_SCATTER_SEPARATION_METRES followed the band
                        down from 2 m to 1.3 m because it is a measurement of
                        the layout rather than a setting. ⚠️ **Since #355 the
                        verge is 3 m rather than 6 m, and the reason is the
                        one thing four passes of tuning never computed**: a
                        perspective cone has an apex, so an item at the verge
                        is off the side of the frame until
                        `(ROAD_WIDTH_METRES / 2 + SCATTER_VERGE_METRES) /
                        spread − CAMERA_BEHIND_METRES` metres ahead of the
                        rider. SCATTER_VERGE_METRES is therefore a
                        VISIBILITY constant as well as a placement one, and
                        three-renderer.test.ts §"the verge and the camera
                        cone" is the gate rather than the note. ⚠️ **Every
                        figure that used to follow that formula here — +1.26 m
                        at a 6 m verge, −1.67 m at 3 m — was taken through a
                        camera #424 replaced**; it is +0.72 m now, on purpose,
                        and `camera.ts` argues it. Each floor in that gate is
                        held from BOTH sides — the shipped verge must clear it
                        and the 6 m one must not, through today's camera — so
                        it cannot be re-pinned to a new constant. ⚠️ #355's
                        own arithmetic OVERSTATES the effect and the file says
                        so: 13.7 items stood in the first 25 m and 9.3 of them
                        were already in frame, so this moved 9.3 to 10.6 and
                        did not fill a bare near field
    src/game/scenery-models.ts
                        which files each kind's shapes come from (#341, #367) —
                        the five ADR 0022 D-3 gives a model, the sixth it leaves
                        alone, the budget on how many shapes a kind may have,
                        and the one rule that says what a model may fetch.
                        ⚠️ **The "geometry and nothing else" note is GONE and a
                        reviewer who remembers it is reading the old file**:
                        since #366 each vertex carries the colour its own model
                        gives it, so `LIT_COLOURS` is no longer a complete
                        statement of the palette and `scenery-palette.ts` is
                        what replaces that claim. ⚠️ Since #366 the
                        resource rule is a REDIRECTION rather than a refusal —
                        the buildings' atlas is committed and every answer the
                        rule gives is a URL of ours, which is a stronger
                        statement than the identity-only one it made before.
                        ⚠️ **Since ADR 0026 (#431) the world goes realistic,
                        and a reviewer who remembers "the geometry is bought
                        and nothing else" or "one CC0 source, one house style"
                        as the rule is reading the old file.** What this file
                        maps is the STYLISED world, which is kept — the low
                        rung, the default and the precached world — and a
                        realistic world of textured, physically based assets
                        is built beside it, a rung a rider chooses (ADR 0026
                        D-3). No rung mixes the two. The engine, this renderer
                        and every placement decision are unchanged
    src/game/scenery-palette.ts
                        what colour the scenery is, now that the models decide
                        (#366) — the linear space a `baseColorFactor` is
                        already in, the rule for sampling an atlas and the
                        orientation trap inside it, the ceiling a pack's own
                        colour is brought under because there is nobody to ask
                        for a darker one, and `SCENERY_PALETTE`: the enumeration
                        that REPLACES `LIT_COLOURS`' completeness claim.
                        ⚠️ Here rather than in `three-renderer.ts` because that
                        file must never name a sun constant, and the ceiling is
                        derived from `world.ts`'s peak irradiance.
                        `model-bytes-testing.ts` beside it is the INDEPENDENT
                        glTF and PNG reader the gate reproduces that table with
                        — the same argument `identity-verifier.test.ts` makes
    src/game/stylised-shapes.ts
                        the stylised world's shapes by setting (#3287) —
                        `buildingSettingOf`, the urban class read as rural,
                        suburban or commercial; `stylisedFoldOf`, which of its
                        mesh's shapes an item is; and `writeStylisedTint`, its
                        seeded tint. The shapes are Kenney files:
                        `scenery-models.ts` §`STYLISED_FOLD_MODELS` names the
                        City Kit (Suburban) houses, City Kit (Commercial)
                        buildings and Nature Kit trees and stones drawn BESIDE
                        each mesh's own model. ⚠️ **A shape is
                        no longer a mesh, and a reviewer who remembers "a
                        variant is a draw call" is reading the old file**: a
                        mesh that holds several shapes is a three
                        `BatchedMesh` (`three-renderer.ts` §`ScatterBelt`),
                        drawn in ONE call through `WEBGL_multi_draw`, each
                        instance as the one shape it names. So the mesh count,
                        `MAXIMUM_SCENERY_VARIANTS` and every draw-call ceiling
                        are what they were, and an item submits its own
                        shape's triangles and no other's
                        (`STYLISED_SHAPE_TRIANGLES`: 2 006 at most for a
                        building). ⚠️ **Only where the driver has
                        `WEBGL_multi_draw`**: without it three draws a
                        `BatchedMesh` one call an instance, so the view builds
                        a belt that draws each mesh's own model alone, as
                        before #3287. ⚠️ **A multi-draw is not one of the
                        context's four draw entry points**: every counter in
                        `browser/` counts it through
                        `browser/realistic/draws.ts` §`watchMultiDraws`, and
                        `game-harness.ts` §`countingTextures` leaves a
                        batch's instance tables out of #366's count of
                        pictures. ⚠️ **No shape is built in code**
                        (they were, until the owner placed the archives on
                        2026-11-26). ⚠️ **The two City Kits declare one atlas
                        name for two images**: `sceneryAtlasOf` answers a
                        commercial building with its own kit's, and a folded
                        building is turned half a turn to face the road
                        (`loadSceneryModels`). The setting is written on
                        a mapped town's lot by `settlements.ts` §`lotsAt`
                        (`ScatterItem.lotSetting`); a ride with no urban class has
                        none, and draws the three Kenney buildings as before
    src/game/models/    the committed .glb files — Kenney CC0, upstream bytes,
                        one ASSETS.toml row each (ADR 0022 D-5). ⚠️ **"Kenney
                        CC0, upstream bytes" describes the STYLISED world only
                        since ADR 0026 (#431)**, and a reviewer who remembers it
                        as the rule for every model is reading the old file: a
                        realistic asset comes from ADR 0026 D-4's source list
                        (⚠️ **since #1275 that list is ADR 0049 D-10's**, which
                        supersedes it and is held in code as `tools/realistic/
                        sources.ts` §`ADMITTED_SOURCES` and §`BARRED_SOURCES`;
                        the pipeline refuses a URL no admitted source owns,
                        a new source is still a superseding ADR, and
                        "AI-generated" means the output of a trained
                        generative model — ADR 0049 D-2)
                        and is DERIVED — reproducible from a recorded input by a
                        committed headless-Blender script (#430), never
                        committed verbatim at source resolution, and none may be
                        committed until #430 teaches ASSET005 the keys that
                        record it. ⚠️ The first
                        binaries in this repository that anything SHIPS, so
                        they land under apps/ and could not land under
                        packages/: ASSET004 admits CC0-1.0 under apps/ only.
                        ⚠️ Since #357 it admits CC-BY-4.0 there too
                        (ADR 0023) — but only with creator, url and modified
                        recorded, because that obligation is continuing and a
                        row alone does not discharge it. Nothing here is CC-BY
                        yet, and ADR 0023 D-7 says the credits screen (#358)
                        lands before anything is
    src/game/three-seam.test.ts
                        what keeps that true, and which illumination classes the
                        scene is allowed. ⚠️ It matches a capitalised `Light`
                        ANYWHERE in the file, prose included, so a helper called
                        `tonedForLight` is a red test — which is why
                        `scenery-palette.ts` calls it `tonedForTheSun` — a grep over apps/ and packages/
                        rather than a review note (#240's epic criterion).
                        ⚠️ Since #286 it allows EXACTLY an AmbientLight and a
                        DirectionalLight; until then it allowed none at all, and
                        a reviewer who remembers "keeps the scene unlit" is
                        reading the old file
    src/game/pacer-choice.ts
                        the rider's pacer choice, turned into a plan or into a
                        refusal (#237) — the one place in the client a
                        BotPacerPlan is built, and therefore the only place the
                        rider's own mass could get into one
    src/game/pacer-preference.ts
                        the pacer's switch and number, kept on the device
                        (#5057), and `companyKept`: whether the chooser opens
                        with the pacer or the group. A number no pacer can be
                        made from is never kept, and the AI pacer's switch,
                        which sends data, is deliberately not kept
    src/game/bare-trees.ts
                        a broadleaf with its leaves down (#4860): the same tree,
                        its leaf cards drawn as the twigs they grew on, a third
                        of them once every leaf is down, and its distant picture
                        drawn the same way (`tools/realistic/draw-bare-trees.ts`).
                        What leaves are left keep autumn's colour until the
                        last is down (`season.ts` §`Nature.held`, #4886). The
                        world's LOAD puts each crown's index in order
                        (`three-renderer.ts` §`readyCrown`), a mesh at a time:
                        on a ride's first winter frame it was one long stop.
                        Since #4931 a crown in LEAF is drawn from the side the
                        camera is on, its nearest leaves first
                        (§`crownFromSides`, `three-renderer.ts` §`faceCrown`),
                        and a broadleaf is compiled for the leaves it has
                        (`three-renderer.ts` §`LEAVES_DOWN`): in leaf its program
                        knows nothing of twigs.
                        ⚠️ Twigs are BLENDED, so while any leaf is down the
                        broadleaves leave `FOLIAGE_RENDER_ORDER` and are drawn
                        furthest first (`three-renderer.ts`
                        §`RealisticVegetationBelt.setBare`). ⚠️ A built-in
                        route's stored light is one set for crowns in leaf and
                        one for bare ones (#4846), each drawn within
                        `STORED_LIGHT_BARE` of its own trees (§`lightTreesOf`):
                        between the two the device's own shade is, which thins
                        with the crowns
    src/game/tree-levels.ts
                        the realistic trees' three levels of detail (#617) —
                        full, middle and impostor, both tree kinds ranked
                        together by distance, two at the first and six at the
                        second whatever the road. ⚠️ **Since #5002 a tree HOLDS
                        its level** (`TreeHandOver`): it gets a finer one when a
                        slot is free and it is the nearest without, gives it
                        back only once the rider is past it and a nearer tree
                        wants it, and is drawn at both levels with a
                        screen-space dither for `handOverSeconds` of the ride between them.
                        A reviewer who remembers a level by RANK and a fade
                        between ranks is reading the old file: two trees
                        swapping ranks swapped shapes, and back.
                        ⚠️ **Since #5002 every tree has a distant picture of its
                        own**, in leaf and bare, and a KIND of tree is one far
                        draw call: the pictures are the layers of one texture
                        (`three-renderer.ts` §`withImpostors`), hold the tree's
                        colour and no light, and are lit as its meshes are
                        (`foliage-light.ts` §`PICTURE_LIT_GLSL`); between two of
                        the eight views the picture dissolves
                        (`IMPOSTOR_VIEWS_GLSL`).
                        ⚠️ **Since #617 the
                        trees are not in `REALISTIC_NEAR_MESHES`**, and a
                        reviewer who remembers "the nearest 3 broadleaf and 3
                        conifer" is reading the old file:
                        `realistic-budget.ts` §`REALISTIC_TREE_LEVELS` is the
                        count, and the arithmetic for why it is not per kind.
                        The middle GLBs carry no image and wear the near file's
                        materials, paired by name (`three-renderer.ts`
                        §`prepareMiddleLevel`). ⚠️ **Since #639 a tree is ONE
                        material a level**, and a reviewer who remembers a call
                        per scan material is reading the old file: the scan's
                        materials are LAYERS of it (`mergeShapeMaterials`), a
                        byte a vertex says which, the texture transforms are
                        baked into the coordinates, and no committed file
                        moved — so the wooded view is 27 calls, not 37, over
                        the same triangles and the same pixels
                        (`realistic-budget.ts` §`REALISTIC_WOODED_DRAW_CALLS`,
                        whose browser-gate control loads the world unmerged,
                        and which the owner's page at `at=2550` is held to
                        as well). ⚠️ Since #617's review only
                        trees the CAMERA can see are ranked
                        (`three-renderer.ts` §`treeCanBeSeen`) — a tree behind
                        the camera used to take the one full slot — and, since
                        #545, not one faded to nothing within
                        `NEAR_TREE_FADE_METRES` of the eye
                        (`near-tree-fade.ts`)
    src/game/realistic-*.ts
                        the realistic world (ADR 0026, #425, #474, #369) — its
                        asset table, its D-6 budget (re-set from validation
                        0002 Part Z's soak by #475; every figure stood), and
                        the arithmetic that makes its sky and sun one sky —
                        and since #622 its air: the fog leaning towards the
                        sky in the direction looked, a valley haze, and why
                        there was no grade until #4639 (`realistic-look.ts`:
                        the clear day's light, the grade inside AgX, the
                        road's hue and the surfaces' variation, ADR 0117).
                        Since #4682 `shade-window.ts` is its soft shade,
                        worked out on the device (ADR 0117 D-5): two small
                        textures in a window that follows the rider, drawn
                        again every 24 m one piece a frame from the plants
                        and buildings the frame already lists, read by the
                        ground's, the road's and the paths' programs. Not a
                        shadow map. Its render targets are the second entry
                        on #703's reviewed list (`realistic-renderer.test.ts`).
                        ⚠️ Baked on the realistic ladder's top TWO rungs only
                        (`quality.ts` §`QualitySettings.deviceShade`): the
                        second step down gives it up and compiles nothing,
                        its programs reading one texel that says "no shade";
                        the last rung builds its code out with the surface
                        detail.
                        Since #4641 a BUILT-IN route may have stored light
                        instead (`light-file.ts`, `light-index.ts`,
                        `stored-light.ts`): the sun's shade, the sky's shade
                        and one bounce, worked out by Blender with
                        `light:bake` (`tools/light/`) and read a 512 m block
                        at a time, for the ground and for what stands on it.
                        It comes in two sets, trees in leaf and trees bare
                        (#4846): a ride reads the index of the one its season
                        asks for as it starts, and no file of the other.
                        The Central Park loop's is committed (ADR 0118,
                        #4846), and a ride on any other route still draws
                        the device's. ⚠️ Run the command again when the
                        planting or a building changes: `tools/light/shipped.ts`
                        says when a set is stale, on every test run for the
                        files it was made from and every night for the code
                        that places and builds (#4846), a plant's size and
                        height among it (#4907). Until then a ride
                        whose plants, houses or mapped buildings are not the
                        ones it was made for draws the device's light there,
                        with no error (`light-witness.ts`, §`agreement`,
                        §`StoredPlan.covers`, since #4845).
                        Since #4644 the riders, their bicycles and the people
                        read it too, at the VERTEX and never the fragment, and
                        take the ground's own light from below:
                        `rider-light.ts`, which also holds a rider's shadow's
                        darkness, the tyres' contact, the cloth's folds and nap
                        and the skin's bleed, each with its TypeScript twin.
                        ⚠️ It shades a rider INSTEAD of `lightAsPlaced`, from
                        the stored light or the window as the road does; a
                        material with both does not compile, so nobody is
                        drawn.
                        ⚠️ **Since #618 its textures stay compressed on the
                        GPU** (ADR 0026 D-8's 2026-09-27 amendment): KTX2,
                        transcoded by three's `KTX2Loader` to ETC2 and ASTC on
                        the tablet, and the budget's texture estimate prices
                        them so — 59.3 MiB where RGBA8 was 136, the sky 40 of
                        it. A reviewer who remembers "every texture decoded to
                        RGBA8" is reading the old file. The
                        renderer half is in `three-renderer.ts` (D-10).
                        ⚠️ **Since #475 a rider CAN choose it**, and a reviewer
                        who remembers "NOT OFFERED to a rider" is reading the
                        old file: `world-preference.ts` is the device's choice,
                        OFF by default everywhere (D-3), set by Settings'
                        Game world switch and read by `GameView.tsx` when a ride
                        starts. `realistic-offered.test.ts` now fails the build
                        if any OTHER module the product ships names a way in.
                        ⚠️ **Since #623 the realistic rider is DRESSED, and a
                        reviewer who remembers a body "coloured by dominant
                        bone" under a sphere cap is reading the old file**: the
                        On Your Left house kit, drawn by
                        `tools/realistic/blender/process_rider.py` from the
                        numbers in `rider_kit.py` (dedicated CC0-1.0, no text,
                        no mark but the owner's shield since #968, which makes
                        its colour and ORM maps CC-BY-4.0), MakeHuman's CC0 skin detail and brows
                        (ADR 0026's 2026-09-28 amendment: MakeHuman's own
                        system assets pack IS the D-4 MakeHuman row; the
                        site's community packs are not), an athletic build
                        from MakeHuman's own targets, a baked normal map with
                        procedural creases (no cloth simulation), and a
                        modelled helmet and glasses — all inside the old
                        8 998 triangles. ⚠️ The helmet's material is
                        single-sided: a lens wound towards the face is culled
                        from the front (#2504). `rider-gear.test.ts` reads the
                        lenses, the closed vents, the straps on the skin and
                        the shoes back out of the file. ⚠️ **Since #2495 it has EYES**, and
                        a reviewer who remembers flat skin under the glasses
                        is reading the old file: a ball in each socket at
                        MakeHuman's own eye, drawn in `rider_kit.py`'s
                        pupil, iris and white, in the HELMET's mesh (so on the
                        head bone, no draw call), its 168 triangles taken out
                        of the body's share (`rider-eyes.test.ts`). The pack's
                        rider (#2485) keeps flat ones. ⚠️ **Since #2493 the
                        file carries a CRASH CLIP** (`crash`, made by
                        step 10 from `rider_crash.py` on `delivery/
                        crash-look.ts`' times): `RealisticRiderBelt` blends
                        the body toward it by the crash's share whenever a
                        marker carries `crash`, never under reduced motion,
                        and the stylised world keeps #2475's roll, which now
                        carries the bicycle's rebound too
                        (`crashRebound`, through `crashedRoll`).
                        ⚠️ **That share is the BODY's, not the roll's**
                        (`crashBodyShare`: wholly the clip's from its
                        `thrown` moment until back on the saddle; by the
                        roll's share the rider fell through the top tube),
                        and the bicycle lands with a rebound
                        (`crashRebound`) that reduced motion never draws.
                        ⚠️ **Since #3022 the clip GETS BACK ON over the
                        whole 3 s stop** (ADR 0094 D-10.3, so `CRASH_SECONDS`
                        is `CRASH_STOP_SECONDS` and B is 40 m by D-2.5): up
                        off the road, the bicycle lifted by saddle and bar
                        (`crashShare` is the LIFT from 1.65 s, at nought
                        from 2.15 s while the rider gets on), a leg over,
                        seated. The bicycle is held still under the rider
                        getting on (`crashHeldShare`: no stroke, bars
                        straight, and cranks turned to parked by
                        `heldCrankAngle` — never `drawnCrankAngle` at a
                        made-up lean, which let them go in one frame).
                        Its moments are in `rider_crash.py` (positions above
                        the road made by `above_road`; a moment's `steps`
                        are in-between keys step 10 makes on a straight
                        line, since a limb turned between two far-apart
                        keys leaves it, `pace` times them, and `legs_of`
                        turns the legs bone by bone where a foot passes
                        its hip) and
                        `realistic-textures.test.ts` holds the body 3 cm
                        off the bicycle, out of the road and moving all the
                        way, for both bodies. Reduced motion keeps D-7's
                        still pose.
                        ⚠️ **Since #2839 the HANDS ARE CLOSED round the
                        hoods** (every body, and the pack's rider): step 9
                        bends MakeHuman's own finger bones in the rest pose
                        AFTER the bakes (the maps are unchanged), turns the
                        forearm palm-down (`GRIP_ROLL`), then carries each
                        hand back to the open hand's middle, because the
                        belt puts that middle on the grip and at the hoods
                        the arm cannot reach further. The body mesh's
                        `extras.fingertips` names each fingertip's vertex;
                        `realistic-textures.test.ts` holds them to the hood
                        through the belt. `rider_female.glb` adds MakeHuman's
                        breast and shape targets (`FIGURE_TARGETS`) and her
                        HAIR, a ponytail and a band under the rim in the
                        helmet's mesh (`rider-gear.test.ts`).
                        #2505: write a lying moment with `on_road`, not in the
                        bicycle's `x`/`y`, and name its `elbows`/`knees`; the
                        test reads the drawn body 3 cm clear of every part of
                        the bicycle. ⚠️ The jersey's main colour is in NO
                        map: `orm`'s blue channel is its share, premultiplied,
                        and the renderer ADDS `share × ` the body's own kit
                        colour, from `three-renderer.ts` §`RIDER_KITS`: the
                        rider's is `bicycle.ts` §`HOUSE_KIT`'s jersey — the
                        app's `accent` in BOTH worlds since #623 — and the
                        pacer's and the ghost's is `PACER_KIT`'s blue. ⚠️ The
                        #368 tint MULTIPLIES the kit a kind wears, and orange
                        over teal was near-black with green leading red while
                        every gate stayed green (#742's review): the stylised
                        belt writes the kit per INSTANCE over vertices marked
                        `oylKit`, at no draw call. Multiplying a white shade by
                        a 0/1 mask instead drew a pale halo on every hem; do
                        not go back to it
    src/game/gradient.ts
                        the gradient control loop (#362) — where #90's driver
                        meets a real trainer, and the answer to "the game
                        computed a hill and never told the machine". ⚠️ Both
                        halves it composes live in `packages/` and had **no
                        caller under `apps/`** for four milestones; a whole ride
                        on Android produced 252 inbound notifications and zero
                        writes. It owns the three things neither package can: a
                        refused write restarts the driver, ending a ride
                        releases the trainer, and a refusal becomes a sentence.
                        ⚠️ **The release is an FTMS Stop through the ride
                        controller's ONE release, and on the one trainer
                        measured it does NOT remove the grade — nor did the
                        Reset PR #442 tried** (#372, §4h). ⚠️ It sends the **grade and nothing
                        else** — the rider's wind is out of scope and their drag
                        area would double-count against the game's own physics.
                        Past a point-to-point route's end (#3345) it eases the
                        grade to 0 % over about 100 m, at 1 % a second at most
                        and only ever toward flat; not on a loop or an
                        open-world view (`gradient.test.ts`,
                        `trainer-wiring.test.tsx` §"#3345").
                        ⚠️ **The HUD's *Pause* eases the trainer to 0 %**
                        (#5056, ADR 0126): `easeForPause`, on a timer of
                        `GameView`'s because the frame loop is stopped, 2 % a
                        second at most, and **nothing written on a flat road
                        or a descent**, where 0 % is the heavier. The first
                        sample after it walks the road back. A workout's
                        pause is its own (`gradient-pause.test.ts`,
                        `pause-eases-trainer-wiring.test.tsx`)
    src/game/trainer-port.ts
                        what the game may ask of a trainer, and the five things
                        it is told when it may not (#362). ⚠️ A `*-port.ts` on
                        purpose: the seam is threaded through JSX, which §4j's
                        own §Limits say the gate cannot follow, so the suffix
                        buys the one rule that looks at the interface instead.
                        The control is handed over **only** in the `ready`
                        state, which is what makes "a machine that does not
                        offer simulation mode is not written to" a property of
                        the construction rather than of a guard. ⚠️ **The fifth
                        state is `workout`, and it is a SAFETY state rather than
                        a fifth flavour of "not available"**: there is one
                        control point on the machine and a running workout owns
                        it, `RideSession` is mounted above the router so
                        `workoutTick` keeps driving ERG targets while the rider
                        is in the game, and the game's own release is an FTMS
                        **Stop** — after which the machine ignores setpoints
                        until it is started again, so ending a game ride would
                        have left the workout's clock running against a machine
                        that had stopped listening while every target reported
                        success. `ride/controller.ts` §`simulationControl`
                        refuses the handle and this supplies the sentence
    src/game/delivery/
                        Delivery (epic #1803, ADR 0059), in the order a ride
                        runs it. **The chooser** (#1818): `StageChooser.tsx`
                        §`DeliveryControl` offers *Ride a Delivery round* only
                        with the realistic world chosen (DL6), the week's day
                        and houses from `delivery-progress.ts` beside it, worded
                        "up to N houses" (#1878); it
                        cannot know the town's houses (no map in its graph),
                        so the press decides and the HUD's *Houses* may be fewer.
                        **The course picker** (#2294): with the round
                        switched on, `GameView` counts every saved route
                        through `courses.ts` (the same corridor port, planned
                        as the press plans, counted by `targets.ts`
                        §`countRoundHouses`, a ceiling on any seeded pick)
                        and each card says "up to N houses", or is greyed
                        with the reason in words; a greyed route is still
                        choosable, for an ordinary ride, and the switch says
                        so. Since #2292 the Games tab reaches the same switch,
                        ON, through its course picker (`game/courses.ts`
                        §`coursesFor`, `?play=delivery`), which counts the
                        same way, and offers no course without the realistic
                        world. Since #2579 a course chosen there opens
                        Delivery's OWN setup (`StageChooser.tsx`
                        §`DeliverySetup`, the page titled *Delivery*): the
                        notices, Ride, the course and its round, no cards,
                        loadout or rooms, and *All ride options* for the
                        whole setup. **The press**, in `GameView`:
                        `ride-round.ts` §`startDeliveryRide` reads the week
                        and `assist-preference.ts` (#1813), draws ONE seed,
                        and `targets.ts` picks the houses (#1808, #1856) and
                        `obstacles.ts` places the obstacles (#1811). A short
                        pick rides a shorter round standing for the day's
                        count (`round.ts` §`Round.dayHouses`), and one of
                        fewer than §`FEWEST_DELIVERY_HOUSES` is no round: an
                        ordinary ride, `hud/delivery-announce.ts`
                        §`TOO_FEW_HOUSES_TEXT` (or §`HOUSES_NOT_READY_TEXT`
                        with no houses read) on the HUD and said once, and
                        the week kept as it was. **Each simulation step that
                        ran**: the throw (`throw-input.ts`, #1810), lane
                        (`steer.ts`, #1820) and gamepad (`gamepad-input.ts`,
                        #1821) intents come in through their ports, and
                        §`stepDeliveryRide` runs `throw.ts` (#1809), the
                        misses, `obstacles.ts` and `round.ts` (#1806); the
                        HUD says it (`hud/delivery-announce.ts`, #1812) and
                        the frame draws it (`in-view.ts`, #1814). **The
                        round's end or the ride's**: §`endDeliveryRide`, and
                        §`keepDeliveryWeek` writes the three counts. Two
                        guarantees hold it, each a red test: DL5, nothing
                        reaches the trainer (#1807, the next entry, and
                        `delivery-wiring.test.tsx`), and DL11, no target
                        leaves the ride (#1817, the entry after it)
    src/game/delivery/delivery-cannot-reach-trainer.test.ts
                        DL5 (ADR 0059 D-2, #1807): no module under
                        `delivery/` reaches, by any static import chain,
                        the trainer-command seam, `trainer-port.ts`,
                        `gradient.ts`, `ride/trainer.ts` or any module
                        that writes to a trainer (found by rule, ADR 0059
                        §Amendments). Fails closed on `import.meta.glob`
                        and on a worker it cannot name. Since #1898 the walk
                        is `src/game/cannot-reach-trainer-testing.ts`, shared
    src/game/lap-race/lap-race-cannot-reach-trainer.test.ts
                        ADR 0060 D-2.2 (#1898): the same walk and forbidden
                        set over the lap race's roots, `game/lap-race/` and
                        `packages/domain/src/lap-race/`
    src/game/lap-race/ride-race.ts
                        a solo lap race inside a game ride (#1906, ADR 0060):
                        `GameView` holds one per ride, asked for by the
                        chooser (#1907: `StageChooser.tsx` §`LapRaceControl`
                        offers *Ride a lap race* on a loop only, first in
                        *Your ride* so a tablet shows it unscrolled (#1970),
                        saying why in words, last, on any other, with its
                        laps, field, tier and
                        items from `lap-race/choice.ts`, and turns a Delivery
                        round off as it is turned on) or a test's `lapRace`
                        prop, on a LOOP route,
                        solo (no room, D-7.3) and never beside a Delivery
                        round. Since #1971 a race rides the world Settings
                        chose: in the realistic one its frame is held to
                        `realistic-budget.ts` §`LAP_RACE_VILLAGE_DRAW_CALLS`
                        (approved 58, 54 since #3319, 53 since #4640, 51 since #5002), never the village's frozen 43, and its
                        bots are split as a room's riders are (#783), and
                        it rides without the pacer a rider chose. Started at
                        the press (assist read from the device, ONE seed
                        nothing keeps), then held on its line for a 10 s
                        countdown of unpaused frames (#2546:
                        §`countLapRaceDown`, read as a room's race through
                        `room-ride.ts` §`countdownRace`, so the hold, the
                        *Race* notice and the region are the room's; nothing
                        steps before Go), stepped one
                        tick a simulation step that ran (bots through
                        `@onyourleft/physics` §`stepBotRace`: a field of
                        mixed personalities from the seed, at the `canny`
                        skill, #1959; each on its tier's course-only race
                        plan, domain `lap-race/plan.ts`, #1960, ADR 0061),
                        the rider
                        DRAWN at effort distance plus race offset (D-3.3)
                        and the bots in their lanes, the HUD's place, item
                        and standings, its sentences owed. Nothing kept at
                        the end. ⚠️ **Nothing of it reaches the trainer**:
                        the grade is still sampled at the simulation's
                        odometer, BEFORE the race steps;
                        `game/lap-race-wiring.test.tsx` rides one power trace
                        as an ordinary ride (standing still on the line
                        through the countdown, #2546) and as a race with items off and
                        on (the rider hit), and holds every write and its time
                        equal, and the recorded ride's channels and laps. ⚠️
                        The bots ride still air on a windy ride: stated.
                        Since #2665 the bots ride a line, not a weave: a
                        lane is kept 10 s and a misjudged one held 60 s
                        (domain `strategy.ts`), a bot leaves a rival's line
                        only for a gust held behind it, and the pack layout
                        (`pack-layout.ts`) moves a bot across at 1.4 m/s,
                        eased at 1.75 m/s², every racer drawn between its
                        last two ticks across as well as along;
                        `lap-race/bot-weave.test.ts` is the gate, read at
                        60 fps through `lapRaceDrawing` and the scene's
                        markers
    src/game/group-ride/choice.ts, ride-group.ts
                        the AI group ride inside a game ride (#3303, epic
                        #3296, ADR 0101): `GameView` holds one per ride,
                        asked for by the chooser (`StageChooser.tsx`
                        §`CompanyControl`, *Ride with a group* above *Ride*
                        beside the pacer since #5057, where turning one on
                        says what it replaced (the other, or a lap race or a
                        round), and a race or a round says it replaced the
                        group, for that ride only: the device keeps the group
                        on. A race says it has no pacer while the pacer's
                        switch stays on, and the pacer's number refuses no
                        race; and §`GroupRideSettings`
                        in *Your ride*: an average speed in the
                        rider's units and 3 to 7 bots, kept on the device by
                        `choice.ts`; one mode a ride, so it and the pacer,
                        the race and the round switch each other off). Not
                        offered on a circuit, a level or the open world, which
                        each say why (`COMPANY_TEXT.missing`); offered on a
                        famous road since #5057 (ADR 0112 D-8.1), and
                        **unavailable, with the reason as the switch's
                        description**, while a workout holds the trainer,
                        or the draft is switched off; another mode switched
                        on then leaves the device's setting alone. On a
                        loop it rides lap after lap (#3369: the plan read at
                        the odometer mod the lap, its time counting laps).
                        It ends at a finish: past it, *Keep riding* rides
                        alone. A
                        target the plan refuses
                        on the chosen route blocks *Ride* with the most (or
                        least) the group can average there. Solo only, never
                        beside a race or a round. Started at the press (the
                        bots formed up ahead of the rider, the rider on the
                        last wheel, ONE seed kept with the ride), then
                        stepped one tick a simulation step that ran through
                        domain `stepGroupRide` on physics'
                        `groupRidePhysics`, AFTER the grade is sampled. Out
                        of each tick: the rider's draft, handed to
                        `GameSimulation.draftWith` as a race's is (and the
                        simulation keeps the in-draft state, so the Draft
                        field and the saved ride's "drafted" are the solo
                        draft's own); `groupSpeedMps`, which is the paced
                        speed while the line is paced to the rider; and the
                        phase and the rider's role, for the log. **The
                        rider has stopped** (`riderStopped`) while the
                        power reading is not live, and the line waits.
                        **A paused ride freezes the whole group** (#3621:
                        `GroupRideSessionStep.paused`, the recording under
                        the ride paused by the rider or the recorder's
                        auto-pause): a paused step steps nothing, so the
                        group's clock, its bots, the cues and the ledger
                        stand still and carry on from there, and
                        `groupRideDrawing` draws each bot where it stands
                        (`GroupRideSession.held`). **And the rider stands
                        with it**: on such a frame `GameView` runs no
                        simulation step (`GameSimulation.skipTo`), and at
                        the HUD's *Resume* a group ride rides none of the
                        time the loop was stopped. Held under the rider's own
                        pause (`GameTrainerPort.recordingPausedByRider`, not
                        the recorder's automatic one) the HUD says *Ride
                        paused* with a *Resume ride* button, and while held
                        it reads no speed. The bots are drawn through the lap race's
                        pack layout **in single file** (#3304:
                        `stepPackLayout`'s `singleFile`, in the middle
                        lane) and the rider is never moved along the road.
                        **Since #3633 each is drawn at its odometer**: an
                        odometer is the front wheel, and the rules ride the
                        line at its real length, a bike and a wheel gap a
                        rider (`@onyourleft/domain` §`GROUP_LINE_SPACING_METRES`,
                        1.75 + 0.65 = 2.4 m; open road is
                        `groupWheelGapM`, and the bike length comes off
                        only in `groupDraftFactors`, a wrapper over the one
                        draft call, ADR 0101 D-3.2 as amended 2026-12-09),
                        so the picture is the line the draft, the seats and
                        the waits read, and a place counts front wheel to
                        front wheel. The member the rules have aside
                        (`rotation.aside`) is drawn one lane to the LEFT
                        (`GROUP_PULL_OFF_LANE`), beside the line and no row
                        of it, and comes back across only once the line has
                        drawn them a bike length of room; when that member
                        is the rider it is the rider's own lane that moves,
                        by `lanes.ts` §`stepSteer`, out through
                        `steeredLateral`, and the lane follows the role, so
                        a pull-off press (#3307) needs to reach the rules
                        only. #3622's move lane to the right is retired by
                        #3633: with the two lines one length nothing is
                        drawn through the rider. A bot of the line that
                        overlaps them along the road in their lane is laid
                        out a place beside them, and none is for a rider
                        beside the line. The layout is handed each
                        member's seat (`PackRacer.seat`), so a pass the
                        rules have seated is drawn at once, and a row steps
                        back at `LINE_STEP_BACK_METRES_PER_SECOND`.
                        A drawing only: nothing reads it back
                        (`line-drawing.test.ts`, every step of a scripted
                        rotation from `line-testing.ts`; the browser case
                        is `lap-race.browser.spec.ts` §"#3304"). ⚠️ **The
                        camera stands back and up** on a group ride
                        (#3371: `camera.ts` §`GROUP_RIDE_CAMERA`, 8.5 m
                        back and 3.5 m up, eased by `GameView` over 1.5 s
                        and back at the finish), applied by `groupRidePose`
                        to the pose's x/z, so every cull that stands the
                        eye behind x/z sees it; the solo camera is
                        untouched. What
                        the ride keeps goes through the port's
                        `groupRideStepped` to the controller's
                        `noteGroupRide` and is saved as
                        `RideFacts.groupRide` (seed, average, size, rules'
                        version, `startedAt` on the recording's clock, a
                        log of phase and role changes, and since #3310
                        `ridden`, where the log ends on the group's own
                        clock, which a HUD pause parts from the
                        recording's, and since #3383 every correction
                        said and quiet mark kept, empty when none and
                        absent only from an older fact); no fact is handed
                        until a recording's elapsed time has been read.
                        `group-ride-wiring.test.tsx` drives the real picker
                        and reads the simulation's own draft factor, the
                        frame's bots and what the recording is handed. ⚠️
                        **A constant-power rider has no brake**: in the
                        line's shelter the same watts are faster than the
                        line, so a simulated rider drifts through the bots
                        and off the front, then back
    src/game/group-ride/rider-input.ts, hud/GroupRideControls.tsx
                        what the rider can tell the group (#3307, ADR 0101
                        D-3.7, D-6.5): **pull off**, a discrete press taken
                        only while the rider's role is `on-front`, and **sit
                        in**, a toggle. `GameView` hands the HUD a
                        `GroupRideRiderInput` on a group ride
                        (`HudPanelProps.groupRide`); the HUD draws *Pull off
                        left* (72 px, `aria-disabled` off the front) and
                        *Sit in* (the design toggle at the 48 px ride size)
                        in the actions panel, inside the touch lock, held
                        drawn while the rider is on the front
                        (`controlsHeld`). **The pull's length** (#3631):
                        *Shorter pull* and *Longer pull* either side of
                        *Pull length 30 s*, under *Sit in*, 10 s to 2 min
                        by 10 s (`pullSecondsAfter`), and a pad's D-pad
                        up/down and shoulders, or the shell's numbered 5
                        and 6 (`readPullLengthPads`, through
                        `GamepadIntents`). `ride-group.ts`
                        §`changeGroupPullLength` holds it
                        (`riderPullSeconds`), hands it to the rotation each
                        step (`riderPullMs`: the pull RUNNING moves, its
                        asks with it) and keeps it (`presses`,
                        `pull-length`); `GameView` says the new length once
                        through the live region
                        (`groupRidePullLengthEvent`). ⚠️ NOT DRAWN ON A
                        PHONE, where a third row does not fit (`theme.css`
                        §"#3631"; a pad still steps it). Since #3700 the
                        SETUP offers it too (*Your pull on the front*,
                        `choice.ts` §`GROUP_PULL_SECONDS_CHOICES`, kept on
                        the device): the ride starts at it, the walkthrough
                        keeps its 15 s, and the fact keeps it
                        (`riderPullSeconds`). **The group's
                        target** (#3424): *Slower* and *Faster* under the
                        pull length, one km/h or mph a press in the
                        rider's units (`groupTargetAfter`), no key and no
                        pad, a held key one press. `ride-group.ts`
                        §`pressGroupTarget` sets `session.retarget`;
                        `GameView` wants its plan of the ROAD LEFT from a
                        planner of its own (`groupRetargetWant`, domain
                        `fromOdometer`) and, each frame, takes the answer
                        once the worker has it (`takeGroupRetarget`): the
                        new plan, the ledger restarted at the press
                        (domain `retargetGroupRide`), the press kept with
                        `targetSpeed` and `takenAt` so a replay takes it on
                        the same frame. ⚠️ A refused target stays as it
                        was and the HUD says why (`targetLimit`, cleared at
                        the next press); a press toward the reach from past
                        it snaps to its edge, once, and quick presses past
                        it to the last whole step inside it (`edgeOfReach`).
                        ⚠️ A press still waiting at the finish is dropped.
                        The route's cells are made once a route (domain
                        `plan.ts` §`CELLS`), so the take costs no walk of
                        the route. NOT DRAWN ON A PHONE,
                        as the pull length is not, NOR ON A TABLET UPRIGHT
                        (over the rider at 800×1280; `theme.css` §"#3424").
                        Three inputs, one press: the lane
                        key toward `GROUP_RIDE_PULL_OFF_SIDE` (**A**, left,
                        one fixed side), the button, and a pad through
                        `GamepadIntents` (`pullOffPadPorts`: a lane change
                        left, and every button a lap race uses its item
                        on). The press goes to `ride-group.ts`
                        §`pressGroupPullOff`: ONE flag, handed to the
                        rotation as `riderSignal` on the next step, so a
                        held key or a mashed button is one pull-off; it
                        also moves the rider's DRAWN lane a lane left
                        through `lanes.ts` (`SceneInput.steeredLateral`),
                        back to the line's once they are neither on the
                        front nor drifting back. ⚠️ A press as the rider
                        ARRIVES on the front, before the line is steady,
                        is held by the rotation and ends the pull as soon
                        as it is. Sit-in is `setGroupSitIn`, handed as
                        `riderSittingIn` on every step. Neither choice
                        outlives the ride, and **what was pressed is kept
                        with it**: each press taken and each sit-in choice,
                        with its ride time, in `GroupRideFact.presses`
                        (`pull-off`, `sit-in`, `sit-out`; absent when
                        nothing was pressed; a mashed button is one entry),
                        because the line replays from them as well as the
                        seed, and `GROUP_RIDE_CODE_VERSION` is **2** from
                        here. Neither reaches the simulation, the gradient
                        session or the trainer's port.
                        `group-ride-wiring.test.tsx` §"#3307" ends a pull by
                        each input through the real `GameView`, with a rider
                        who holds a wheel. ⚠️ A group ride now mounts
                        `GamepadIntents`, which asks for ONE animation
                        frame at mount: a test that hands out frames one
                        callback at a time loses a ride frame to it
    src/game/group-ride/plan-solve.ts, plan-worker.ts
                        the group's plan SOLVED ONCE, IN A WORKER (#3614,
                        the owner's ruling of 2026-12-01: the app says
                        when it is working, and never freezes without a
                        word). One solve of a 48 km route is 1.6 s on a
                        desk, and the chooser ran up to four on its own
                        thread on every change. ⚠️ A plan reads **the
                        route and the speed, nothing else**, and a ride's
                        re-plan on *Slower* or *Faster* (#3424) also its
                        odometer and capacity (`GroupPlanRoad`): an answer is
                        kept under the route's profile object and the
                        speed (`GROUP_PLANS_KEPT` a route; `keyOf` adds the
                        road left when there is one), so the size,
                        the kind and the coaching ask nothing. The chooser
                        never solves: `choice.ts` §`groupRideSetup` reads
                        what is KNOWN and lists what it lacks,
                        `GroupPlanner.want` solves those in
                        `plan-worker.ts`, one at a time, and a newer want
                        ENDS a solve no longer wanted. While the asked
                        group's plan is being made `GroupRideAsked.planning`
                        is set: *Ride* is `aria-busy`, unavailable,
                        described by the line beside it, and ignores a
                        press. ⚠️ That `role="status"` line is straight
                        after *Ride* (`StageChooser.tsx`
                        §`GroupPlanningLine`, the owner's ruling on
                        PR #3624), mounted EMPTY wherever the group's
                        control is, switch off too, so its words are
                        announced; and it reads
                        `GROUP_RIDE_PLANNING_TEXT` only once a plan has
                        been `GROUP_RIDE_PLANNING_DELAY_MS` (half a
                        second) in the making, so a test of the words
                        needs a fake `setTimeout`. The press reads the kept
                        answer (`groupRidePlan`, through domain
                        `groupPlanOf`): no solve. ⚠️ jsdom has no `Worker`,
                        so every other suite solves in `want` itself and
                        never sees a plan being made:
                        `plan-worker-testing.ts` §`HeldPlanWorker` stands
                        where `Worker` does and answers when told. ⚠️ A
                        route fixture shared by a file's cases is planned
                        once for the file: a case about planning needs a
                        route of its own. `group-ride-planning.test.tsx`
                        counts solves through the real `GameView`;
                        `browser/ride-hud-group.browser.spec.ts` §#3614
                        holds the built worker to answering
    src/game/group-ride/walkthrough.ts
                        the FIRST-RIDE WALKTHROUGH (#3425): one slow
                        rotation, each step said on the cue line BEFORE the
                        change it names. Offered on *Your ride* the first
                        time the group is switched on on a device, with
                        *Skip* (`StageChooser.tsx`
                        §`GroupWalkthroughControl`), and from the setup's
                        own *Show me how it works* at any time after;
                        `GroupRideKept.walkthroughSeen` keeps a skip or a
                        ride to the end. Its group is `choice.ts`
                        §`groupWalkthroughChoice`: three bots, 85 % of a
                        suggested speed or 22 km/h with none, held inside
                        the plan's reachable range, and a 15 s rider's pull
                        through domain `RotationSetup.riderPullMs`
                        (`GROUP_RIDE_CODE_VERSION` **3**; absent, the line
                        is `main`'s, which `rotation.test.ts` holds to
                        `fixtures/rotation-main.ts`). `stepWalkthrough` is a
                        ratchet that READS the line after the rules decide
                        and hands nothing back, so no step waits for a
                        press and no rule waits for a step; the ordinary
                        cues are not shown while it runs nor for the shown
                        time of its last sentence. Sitting in ends it with
                        one sentence; a rider brought round by the
                        hand-over (#3499) ends it at *done* (#3542,
                        `GROUP_RIDE_CODE_VERSION` **18**). The fact says so
                        (`GroupRideFact.walkthrough`). Since #3486 its
                        choice names Learn and the setup's fade, and ridden
                        to its end it hands the ride to the setup's speed:
                        a `chosen-speed` change of the target, solved and
                        taken as a *Faster* press is (version **27**); a
                        rider who sat in keeps its speed.
                        `walkthrough.test.ts` holds each sentence's frame
                        before its change in the line's own log
    src/game/group-ride/group-ride-cannot-reach-trainer.test.tsx
                        ADR 0101 D-6.6, the owner's ruling 4: **its first
                        case** (#3303). In simulation mode a ride with the
                        group sends the trainer, write for write and the
                        release included, what the same ride sends without
                        the group at the same draft factors (kept from the
                        first ride and handed to the second by a wrapped
                        `GameSimulation`). **The presses** (#3307): a ride
                        that presses pull off before every frame, ends a
                        pull by a press, toggles sit-in and eases off the
                        back is held, write for write, to the same power on
                        the same frames at the same factors with no group.
                        **The worst case** (#3308): one ride selects every
                        cue kind and takes a pull, a press, sit-in, a gap,
                        off the back, the sweep, a wait to a stop and a
                        regroup over a climb, held write for write to its
                        twin at the same factors, the release included;
                        ridden a part a case. **ERG**: a workout with the
                        group forced beside it sends the same bytes at the
                        same frames, and the same release after *End ride*.
                        **The walkthrough** (#3425): started by the setup's
                        *Show me how it works*, held write for write to the
                        same ride at the same factors with no group.
                        **Slower and Faster** (#3424): five of each and four
                        more *Faster*, the last refused, pressed on the HUD
                        through a minute's ride, held write for write to
                        its twin at the same factors with no press.
                        ⚠️ No sound yet: #3306 adds its ride here
    src/game/group-ride/group-ride-imports-cannot-reach-trainer.test.ts
                        its static half (#3308): the shared walk and
                        forbidden set over `game/group-ride/`,
                        `packages/domain/src/group-ride/`, the physics and
                        the three HUD modules. `check:wiring`'s WIRE005
                        refuses a direct import of a seam or game trainer
                        module from `game/group-ride/` besides
    src/game/lap-race/room-race.ts
                        a lap race in a ROOM (#1911, ADR 0060 D-5.4): from
                        the room's first frame of a room whose welcome says
                        `lapRace`, `GameView` sends the rider's lane and
                        item-use INPUTS (`room-port.ts` §`changeLane`,
                        §`useItem`), shows them at once (lane, item gone, a
                        tailwind's own offset) until a frame covers the input
                        (`ackSequence` past it, or a frame interval after),
                        then the room's; the rider's offset is DRAWN eased to
                        the room's. The HUD reads `roomLapRaceState`, the
                        room's frame as `@onyourleft/domain` shapes a race.
                        ⚠️ **Nothing of it reaches the trainer**:
                        `room-lap-race-wiring.test.tsx` holds every write
                        equal to a solo race with items off while the room
                        overrules three predictions
    src/game/lap-race/model-race.ts, model-tactics-port.ts
                        AI bots in a solo lap race (#2710, ADR 0071): the
                        option and its consent in the chooser only while the
                        instance offers its local model; the race asks every
                        4 s of race time through the tactics port (sealed, the
                        one instance module), logs each reply at the race
                        time it arrives, and rides a decision through domain
                        `lap-race/model-race.ts` §`applyModelMoves` (the
                        body's limits outside; ADR 0073's strategy, which
                        lifts ADR 0071 D-3.6's rules, with ADR 0074's sprint
                        backstop, behind the `ModelMoveStrategy` seam). Any miss rides seeded. The record goes to `RideFacts.lapRaces`.
                        Since version 4 (#2759, ADR 0076) a model race deals
                        its own field, domain `lap-race/model-field.ts`: each
                        style its legs and a body (mass, strength around the
                        tier); the seeded race keeps its one-body field
                        Since version 5 (ADR 0076 D-11) late is past 8 s
                        and a decision holds 10 s
                        Since version 7 (#2836, ADR 0081) the race asks about
                        ONE bot at a time, round the field, a second apart at
                        most: domain `lap-race/model-tactics.ts`
                        §`modelTacticsAsk` makes its cue words and a menu of
                        two to four moves (§`modelTacticsOffer`), the model
                        picks from the menu with a reason word first, and a
                        decision holds for that bot alone. A model `sit-in`
                        is no opinion (`ADR_0081_MOVE_STRATEGY`): the seeded
                        tactics decide, so a model that only says `sit-in`
                        rides the seeded race to the bit. The record also
                        keeps who each bot is, what each call offered and
                        who chose each move (`model`, `seeded`, `instinct`)
                        ⚠️ Raise `LAP_RACE_BOT_CODE_VERSION` and APPEND a key
                        to `model-race-golden.json` for any change to bot
                        output; never edit an old one
    src/game/lap-race/race-input.ts, item-input.ts, item-input-port.ts
                        a lap race's lanes and item use (#1901, ADR 0060
                        D-5.4, D-13): race INPUTS only, a lane and "use the
                        held item" handed to `stepRace`'s next tick. The
                        lanes and keys are Delivery's (`lanes.ts`); the item
                        key is W, the HUD's `hud/ItemControl.tsx` is one
                        button inside the touch lock (never exempt),
                        `aria-disabled` while nothing is held (#1968; the key
                        and a pad are left to the race), and a
                        pad's throw buttons use the item. `race-input.test.ts`
                        rides one power trace with and without presses and
                        reads every tick's effort distance and speed back
                        equal. Since #1906 `GameView`'s steer and item ports
                        hand it the presses, through `ride-race.ts`
    src/game/lap-race/assist-preference.ts, src/game/lap-race/assist.ts
                        the lap race's assisted setting (#1905, Delivery's
                        #1813 pattern): items off, auto-use, no knock-back on
                        me, gentler bots. Kept on the device, read only by
                        Settings and `game/lap-race/`. "No knock-back" is the
                        model's own: `createItemRace`'s `shieldedIds`, and a
                        hit on a shielded racer does nothing (`items.ts`
                        §"A shielded racer"), solo races only. Since #1906
                        `ride-race.ts` applies it at the press and each tick
    src/game/lap-race/in-view.ts
                        what a lap-race frame draws (#1902, ADR 0060 D-10.4):
                        every pick-up point of every lap on the frame's road,
                        each puddle in its lane until it dries, and each
                        racer's hit effect (`hitLook`) while a slow-down runs
                        on them. #1899's items resolve on the tick they are
                        used, so NOTHING is ever in flight to draw. It reaches
                        the view on `port.ts` §`SceneFrame.lapRace`, the hit on
                        `RiderMarker.hit` (so it is drawn where `scene.ts` drew
                        the racer), and the bots as `bot` markers through
                        `SceneInput.raceBots`, in their lane and moved aside
                        only to make room for the rider. `three-renderer.ts`
                        §`LapRaceBelt` draws it in THREE instanced calls
                        whatever the count, and the bots cost none: they are
                        instances of the riders' meshes (#368). ⚠️ **WCAG
                        2.3.1**: the hit's brightness swings on the RACE's
                        clock at 0.4 Hz, so a second hit never restarts it,
                        and under reduced motion it is steady; `in-view.test.ts`
                        counts the luminance changes over the timeline in both
                        forms. Since #1906 `ride-race.ts` is its caller.
                        ⚠️ **Its own ceiling is the STYLISED world's** (#1903,
                        ADR 0060 D-10.2, stylised first by D-14 Q5):
                        `realistic-budget.ts` §`LAP_RACE_SCENE_DRAW_CALLS`,
                        14 — approved by the owner, 2026-10-31 (desktop
                        measurement; tablet reading after #1906) — the
                        scenery-free start-line frame's 11
                        (§`STYLISED_SCENE_DRAW_CALLS`, held equal to
                        `game.browser.spec.ts` §`SCENE_DRAW_CALLS`) and the
                        belt's three, only while a frame carries a race;
                        §`stylisedSceneDrawCallCeiling` is the one place that
                        choice is made. The village's 43 and Delivery's 46
                        are unchanged, and `villageDrawCallCeiling` never
                        returns 14. `game.browser.spec.ts` §"#1903" counts the
                        race's frame. Since #1972 the owner's realistic page
                        draws it for the tablet reading:
                        `?world=stylised&race=worst` (REFUSED in the realistic
                        world, and beside `delivery`, `town` and `route`)
                        hands every frame the worst case on the scenery-free
                        frame (`browser/realistic/lap-race.ts`) and publishes
                        the 14 as `raceCeiling` (and no `villageCeiling`),
                        what the belt drew as `race`, and both on its
                        `OYL-REALISTIC` line and readout;
                        `realistic-lap-race.browser.spec.ts` holds it
                        (required, not nightly: the stylised world)
    src/game/open-world/open-world-cannot-reach-trainer.test.ts
                        ADR 0088 D-5.2 (#2897): the same walk and forbidden
                        set over the open-world ride's roots, every non-test
                        module under `game/open-world/` and
                        `packages/domain/src/route/rolling.ts`, with D-5.2's
                        three plantings (`gradient.ts`, a seam module, a
                        trainer-control writer) each a red case; since
                        #2898 also the HUD's junction prompt
                        (`hud/JunctionChoicePrompt.tsx`, its words in
                        `hud/junction-text.ts`, and `hud/GamepadIntents.tsx`,
                        which hands it a pad's turns), named as roots, with
                        the prompt importing `gradient.ts` a red case
    src/game/open-world/turn-limits.ts
                        where an open-world ride offers NO turn, on purpose
                        (#3124), and the words the open-world start screen's
                        help says it in (`shell/routes.ts`, drafts for the
                        owner). Each limit is an accepted ADR decision:
                        service ways, i.e. driveways, car parks and alleys
                        (ADR 0091 D-3, D-9 Q2); `access` `no`/`private` and
                        motorways (D-3); footways, cycleways, paths, tracks
                        (D-3, D-9 Q1); a street mapped to stop more than 3 m
                        short of the road (D-4, `T_SNAP_METRES`); and a
                        junction whose choice is final (100 m before it,
                        ADR 0088 D-1.5, ADR 0087 D-6.2) before it was ever
                        prompted, whose pop-up says "Too close to the last
                        junction to choose". Since #3129 (ADR 0088's
                        amendments of 2026-11-24) the pop-up offers the
                        first junction not yet final within 250 m while the
                        next is final, titled "At the 2nd junction"
                        (`junction-choice.ts` §`promptedJunction`), and a
                        U-turn within 100 m past a junction takes the street
                        came along as its default (`RollingRoute.uTurn`), so
                        a dense town and a quick U-turn are offered. A one-way
                        street is offered BOTH ways (ADR 0091 D-5): not a
                        limit. `junction-limits.test.tsx` rides each through
                        the real game screen and holds its words in the help.
                        ⚠️ A new reason a junction offers no turn goes in this
                        list and that test, or it is a defect
    src/game/draft-cannot-reach-trainer.test.tsx
                        ADR 0038 D-1 and D-4, ADR 0059 D-2 (#2423, epic
                        #2421): a draft changes the rider's speed and
                        nothing else. The real `GameView`, ride controller
                        and #44 simulator, one power trace on
                        `rollingRoute()` at k = 1 and at `draftWith(0.6)`,
                        read back as control point octets: every simulation
                        write is the road's grade at the odometer and the
                        protocol client's defaults for the rest, a
                        workout's ERG writes are the same bytes at the same
                        frames, and the release the same bytes. A new
                        drafting source (#2425, #2422) keeps it green
                        UNMODIFIED
    src/game/solo-draft-cannot-reach-trainer.test.tsx
                        #2425's runs of that gate, beside it: the same
                        assertions on the production solo path (the picker's
                        pacer or *Race your own*, the device switch on
                        against off, `k` set per step by the simulation),
                        and the drafted run rode further
    src/transfer/delivery-targets-not-exported.test.tsx
    src/privacy/delivery-targets-never-sent.test.ts
                        DL11 (ADR 0059 D-4, #1817): a real recorded round
                        over `delivery-town-testing.ts`
                        §`DISTINCTIVE_TOWN_LAYOUT` leaves no target point,
                        seed or Delivery word in the stored ride, any table,
                        the device's `localStorage` (the week is its three
                        counts), any FIT/GPX/TCX export or the sync payload;
                        and, in source, nothing under `instance/`,
                        `transfer/`, `recording/` or `apps/instance/`
                        imports `delivery/` (through relative chains),
                        `delivery/` calls no `console`, and every throw in
                        it has a case whose message is held free of the
                        fixture's digits, counted against the throw sites
    src/game/delivery/ride-round.ts
                        a Delivery round inside a game ride (#1816, ADR
                        0059): started at the press (the week and the assist
                        read from the device, the houses picked and the
                        obstacles placed from ONE seed nothing keeps), stepped
                        on exactly the simulation steps that ran (none while
                        paused: `obstacles.ts` warns why), a house missed once
                        its window has closed behind the rider with no parcel
                        still coming, the round's score kept change by change
                        through `obstacles.ts` §`roundScore` (crashes in it,
                        never below nought), and the week's counts kept at the
                        round's end or the ride's. `GameView` holds one per
                        ride, solo only (DL9), asked for by the chooser since
                        #1818 (or the developer route `#/game?delivery=on`),
                        and none where the pick is under 3 houses. ⚠️ **Nothing
                        of it reaches the trainer** (DL5): it reads the
                        simulation and writes to itself, the HUD and the frame;
                        `game/delivery-wiring.test.tsx` rides one power trace
                        with and without a round and holds the trainer's
                        writes, each grade and its time, equal, and the same
                        pair saved by the real ride controller reads back the
                        same channels
    src/game/delivery/traffic.ts
                        which of `moving-cars.ts`' cars a round has, and where
                        its rider is drawn while one passes (#4553, #4554,
                        ADR 0114): SCENERY, read by nothing that decides the
                        round. ⚠️ **It only drops the model's cars**, never
                        adds or moves one: off every obstacle's stretch
                        (`obstacles.ts` §`obstacleReach`, which a NEW KIND of
                        obstacle must state), off an oncoming-side house's
                        window and 40 m lead (one that must NOT get a parcel
                        too), wherever the ease or a tight bend would bring the
                        rider and a car or an obstacle together, and at a
                        route's own ends (ADR 0114's Amendments).
                        §`clearOfTraffic` is the ease, left lane to middle, a
                        function of the drawn distance; §`trafficSway` leans
                        the bicycle by what of a lane change is drawn. `GameView`
                        plans it once a round and hands each frame its oncoming
                        cars (`scene.ts` §`SceneInput.roundTraffic`; crossing
                        ones are #4555), on a rung that draws them, or the
                        rider is not eased. Drawn by `DeliveryBelt` as
                        instances of the obstacles' call, no call of their own,
                        obstacles and cars together ≤
                        `DELIVERY_OBSTACLE_INSTANCES_MAX` (20);
                        `camera-clear.ts` holds the eye off them. ⚠️ **Nothing
                        flows back**: `delivery-wiring.test.tsx` rides one
                        round with and without them, step for step the same
    src/game/delivery/in-view.ts
                        what a Delivery frame draws (#1814): a marker on each
                        house still EXPECTING a parcel, a parcel only while it
                        flies, every obstacle where `obstacles.ts` has it,
                        placed on the frame's corridor as `scene.ts` places a
                        rider and dropped off its ends. It reaches the view on
                        `port.ts` §`SceneFrame.delivery`, which `GameView`
                        fills on every frame of a ride running a round
                        (#1816). ⚠️ The frame's types are `port.ts`' and the
                        obstacles' footprints are restated in the renderer
                        (pinned by `delivery-belt.test.ts`), so the view
                        reaches no `delivery/` module. `three-renderer.ts`
                        §`DeliveryBelt` draws it in THREE instanced calls
                        whatever the count, the obstacles' three shapes sharing
                        one by a vertex-kind collapse, and a view builds the
                        belt only on the first frame that carries a round, so
                        an ordinary ride's village frame stays at 43 (45 until #5002).
                        ⚠️ **Since #1815 the village frame has TWO ceilings**
                        (`realistic-budget.ts`, owner ruling DL6b, ADR 0059
                        D-3): `REALISTIC_VILLAGE_DRAW_CALLS`, frozen at 43 (45 until #5002), for
                        every frame with no round, and
                        `DELIVERY_VILLAGE_DRAW_CALLS`, 46 (the 43 and the
                        belt's three), only while a frame carries one;
                        `villageDrawCallCeiling` is the one place that choice
                        is made. A second constant and not a raise of the
                        first, because the owner accepts the tablet's extra
                        dropped frames (#1523) for Delivery only. The owner's
                        page's `?delivery=20` draws the worst case
                        (`browser/realistic/delivery.ts`), held by
                        `realistic-delivery.browser.spec.ts` (nightly); that an
                        ordinary frame is never held to it is
                        `realistic-budget-village.test.ts`. ⚠️ **The three
                        calls do not bound the triangles** (#2362): every
                        obstacle instance submits the whole roster,
                        `three-renderer.ts` §`DELIVERY_OBSTACLE_TRIANGLES`
                        (1 546, one car painted per instance), pinned by
                        `delivery-belt.test.ts`; the 20-piece village frame
                        is held to `realistic-budget.ts`
                        §`DELIVERY_VILLAGE_FRAME_TRIANGLES` (205 000;
                        measured 201 356) by the same nightly spec.
                        ⚠️ **Since #2847 (ADR 0085) the realistic world's
                        parked cars are three of GGBotNet's CC0 PSX Style
                        Cars** — a saloon, a hatchback and a station wagon
                        (`public/realistic/cars.glb` and one atlas,
                        `cars_atlas_256.ktx2`, from
                        `tools/realistic/blender/process_vehicle.py`; #2540's
                        Kenney sedan until then), their wheels and indicators
                        apart and posed per instance in the same call
                        (`withDeliveryCarPose`, from `port.ts`
                        §`DeliveryCarMotion`). A car's body is chosen by its
                        place on the round (`deliveryCarBody`), and every
                        instance submits all three bodies and collapses two:
                        the roster `DELIVERY_REALISTIC_OBSTACLE_TRIANGLES`
                        (1 640), the frame 203 263. The atlas's alpha says
                        which texels wear the instance's paint, and its
                        coordinate and the body ride in attributes already
                        bound (14 slots, `DELIVERY_MOST_VERTEX_ATTRIBUTES`);
                        the stylised world keeps its own car.
                        ⚠️ **A car pulling out DRIVES out**, and a reviewer
                        who remembers it crossing sideways at 1.5 m/s is
                        reading the old file (the owner, on the tablet: it
                        "just slid sideways onto the road"):
                        `delivery/obstacles.ts` §`carPullingOut` runs it 8 m
                        up the road as it comes 2 m across, in 3.2 s, turned
                        at most 20.6°; what meets the rider is the drawn
                        car itself, turned (§`obstacleFootprint`, an exact
                        separating-axis test), and the hold-clear and the
                        camera read the same rectangle; it stops with its
                        wheels straight; and `in-view.ts` hands the view
                        its `DeliveryCarMotion`, which nothing produced
                        before, so the wheels never rolled. Its indicator is
                        lit steadily under reduced motion
                        (`DeliveryDrawInput.steadyIndicators`)
                        ⚠️ **A slow car ahead (#4556, ADR 0114 D-10) is
                        moved by the DRAWN rider's distance, never by a
                        clock**: `delivery/obstacles.ts` §`slowCarAt` takes
                        metres, `sinceSetGoing` gives an obstacle its seconds
                        or, for this one, its metres, and a caller that hands
                        it seconds draws a car nobody meets. It is met once,
                        in the rider's lane, passed in the middle or the left,
                        and drawn as the car pulling out is
                        (`three-renderer.ts` §`drawnAsKind`, so no triangle
                        and no call) with both lamps flashing. It needs a
                        stretch of 180 m and every shipped level's are 143 to
                        167 m, so `stretchesFor` lengthens its own and shares
                        what is left among the others, none under 120 m
                        Since #2577 a parcel's landing is SHOWN for 1.5 s
                        (`ride-round.ts` §`DeliveryRide.landed`, with the
                        points it moved the score by): a `delivered` ring on
                        the house, a `missed` cross where it fell (two marker
                        kinds, 28 triangles an instance, no draw call), the
                        Score field's word under the score and its
                        sentence. It is heard once, by #3012's game-bus
                        `delivery-delivered`; #2577's own cue-bus pair was
                        dropped as a duplicate (owner, 2026-12-09)
    src/game/delivery/steer.ts, src/game/lanes.ts, src/game/steer-port.ts
                        lane steering in a Delivery round (#1820): three
                        lanes, a steady 0.4 s move between them, keys A and
                        D through `hud/SteerKeys.tsx` and `steer-port.ts`.
                        Since #1901 the lanes, keys, steer state and port
                        are `game/lanes.ts` and `game/steer-port.ts`, which
                        the lap race shares; `delivery/steer.ts` re-exports
                        them and keeps its own two refusals (#1817 counts
                        them there). A
                        DRAWING: it reaches `scene.ts` §`lateralOf` through
                        `SceneInput.steeredLateral` (the rider only), and the
                        bicycle's turn and lean through `SceneInput.steeredSway`
                        (#2456, `lane-change-lean.ts`: a damped sideways
                        speed `GameView` holds beside the camera's heading), and the
                        obstacles through their rider offset, never
                        `simulation.ts`. A room ride ignores it (DL9). With
                        steering, `obstacles.ts` may place an obstacle that
                        STANDS in one lane, one per stretch, so a lane is
                        always clear. Wired into the ride by #1853: the
                        round holds the steer state and steps it, and the
                        rider is drawn exactly where the obstacles meet them,
                        a level bot or ghost making the room. One just behind
                        is held aside until its front wheel is behind the
                        camera's eye, then eases to its line (#1863)
    src/game/lane-change-lean.ts
                        how a lane change is DRAWN (#2456): the bicycle turns
                        into the move and bicycle and rider lean, then
                        straighten on arrival. Pure; the rider stays drawn at
                        `steeredLateral`, so nothing the obstacles, race or
                        trainer read changes. A standstill still yaws a
                        little (the turn rate floors the speed at 10 m/s) but
                        does not lean; a lap-race bot is turned at its own
                        speed, floored at 3 m/s (#2665,
                        §`BOT_TURN_SPEED_FLOOR`). ⚠️ **Since #2494 the BARS turn too**:
                        `scene.ts` §`drawnSteer` gives each marker the
                        kinematic steer (`bicycle.ts` §`steerAngle`, clamped
                        at 20°) of the drawn heading's turn rate (from
                        `SceneInput.steeredSwayRate`) or a bend's lean, and
                        both belts turn the fork, front wheel and bar about
                        the 72° head tube in the vertex shader
                        (`three-renderer.ts` §`withSteering`, no draw call);
                        the realistic hands are solved to the turned grips
    src/game/bicycle.ts §`wheelAngle`
                        ⚠️ **The realistic bicycle's wheels TURN since #4944**
                        and are not placed by a matrix of their own: every
                        marker and scenery cyclist carries how far they have
                        turned (`RiderMarker.wheelAngle`), the metres it has
                        been DRAWN going over the wheel's radius, and the
                        parts' vertex shader turns each
                        wheel about its hub before the bars steer it
                        (`three-renderer.ts` §`withMovingBicycle`, no draw
                        call). Read from distances that never step back at a
                        lap or a new open-world view
                        (`SceneInput.profileStartsAt`). The stylised wheels
                        have no spokes and stay still. Held by
                        `wheels-turn.test.ts`, and on the screen by the
                        nightly `game.browser.spec.ts` §"#4944"
    src/game/aero-bike.ts
                        the realistic world's road bike (#5037, ADR 0122):
                        what each part of `aero_bike.glb` moves with, and by
                        how much, once here and said again in the shader
                        (`three-renderer.ts` §`withMovingBicycle`) from these
                        numbers. ⚠️ Its steering axis and its pedals' width are
                        its own, not `bicycle.ts`'. From
                        `SPOKE_BLUR_FROM_RADIANS` a frame the spokes give way to
                        a haze, and at the full blur the wheel is held
                        still, which is what stops them running backwards
                        (`trackWheel`). ⚠️ So whatever is on a held wheel and
                        is not round must go with them, and the model marks it
                        (`_SWEPT`, `AERO_SWEPT`): a new piece needs its mark.
                        The haze (`wheelHaze`) is BLENDED, by
                        `RiderSilhouetteBelt`, whose one draw also throws the
                        riders' shadows, because the village frames have no
                        draw call left; dithered, it was a net of dots.
                        Its metal
                        mirrors the drawn ground's brightness, not the sky
                        photograph's brown field (`rider-light.ts`
                        §`mirroredGround`). A paint scheme is three maps
                        and a line of `AERO_BIKE_PAINT`. Since #5046 the rider
                        chooses one in Settings, a KEY on their athlete row
                        (`packages/store/src/bicycle-paint.ts`), and it goes to
                        the world's load, not to a view: `three-renderer.ts`
                        §`loadRealisticWorldPainted` repaints a world an
                        earlier ride loaded, and holds one scheme's maps.
                        ⚠️ Everybody untinted wears it, a room's riders with
                        the rider, and no room is told it
                        (`privacy/calorie-inputs-stay-here.test.ts`). Settings'
                        picture of the rider (#5170, `rider-preview.ts`,
                        `three-renderer.ts` §`createRiderPreview`) is these same
                        belts on a small scene: a new part of a rider needs
                        nothing there, a new FILE of one a line in
                        `RiderPreviewModels`, and `realistic-textures.test.ts`
                        §"the rider in Settings" compares the two mesh by mesh. The
                        shape is held by
                        `aero-bike.test.ts`, the rider's hands, feet, saddle
                        and knees by `aero-bike-contact.test.ts`, both on the
                        committed file through the product's own loader
    src/game/gamepad-port.ts, src/game/delivery/gamepad-input.ts
                        a gamepad's throws and lane changes (#1821), through
                        the W3C Gamepad API: polled once a frame by
                        `hud/GamepadIntents.tsx`, only while a pad is there,
                        to the same two ports the keys reach. Only a
                        `standard`-mapping pad is read, at the W3C indices;
                        one press is one intent; an axis outside −1..1 or not
                        finite asks for nothing. ⚠️ Whether the Android
                        shell delivers pads is spike 0027 (#1819), unmeasured
    src/game/delivery/controller-port.ts
                        a paired steering controller's events (#1826), as
                        #1822's codec reads them. `ride/steering-controller.ts`
                        implements it; the game is handed the port, never the
                        client, because the clients write to the controller
                        and so may not be imported under `game/delivery/`
    src/game/delivery/controller-input.ts, lane-input-port.ts,
    src/game/hud/ControllerIntents.tsx
                        a controller's steer buttons, handlebar angle and
                        throws as Delivery's intents (#1827), handed on once
                        an animation frame, at most one of each, by the HUD on
                        a solo round only. ⚠️ The angle SELECTS one of the
                        three lanes (10° to a side, back to the centre within
                        5°); it is not a proportional offset, because
                        `lanes.ts` and ADR 0060 D-6.3 need spike 0030's
                        reading re-run before any continuous steer
    src/game/rider.ts   what the rider and their bicycle weigh together, what
                        air they ride through, and — since #365 — **how much of
                        it they are pushing**. ⚠️ `RideConditions.coefficients`
                        was `undefined` on every ride, so everybody was
                        simulated as Martin's track racer: 150 W gave 20.1 mph
                        on the flat against about 17.8 for a rider on the hoods.
                        The three positions and the game's own `C_RR` are here
                        and the drag area is set through `withDragArea`, never
                        by editing one factor. ⚠️ **`packages/physics` keeps
                        Martin's and must** — it reproduces its source paper and
                        `martin-1998.test.ts` rests on it. ⚠️ **Since #325 it exports a
                        FUNCTION and no `RIDER_MASS_KILOGRAMS`** — the mass is
                        the athlete's own now, so a reviewer who remembers a
                        constant to assert the bot's 75 kg against is reading
                        the old file; `rider.test.ts` §"#325 criterion 4"
                        asserts the bot is unmoved across two rider masses
                        instead, which is the same claim without the
                        coincidence. The bicycle is added
                        here and nowhere else, and the air is still a
                        placeholder: there is no altitude in the store at all
                        yet. ⚠️ It carries NO headwind and must not: since
                        #326 the wind is a vector on `SimulationSetup`, resolved
                        per step, because a headwind is not "everything about
                        the ride that does not change from tick to tick" — the
                        rider turns
    src/game/wind-choice.ts
                        the rider's wind, typed in and turned into a `Wind` or
                        into a refusal (#326) — and the answer to that issue's
                        fifth criterion, which is that the source is
                        **rider-entered**. Anything external is #248 and is not
                        attempted here. ⚠️ **It is the ONLY place a wind is
                        chosen**: #335 settled that it cannot be changed
                        mid-ride, and `simulation.ts` §`SimulationSetup.wind`
                        is where that is written down
    src/game/hud/       the ride HUD (#94) — and since #396/#397 its ONE live
                        region: `announce.ts` is the pure core (one sentence per
                        window, priority by ORDER never by politeness, lower
                        items dropped not queued, no clock, no speechSynthesis —
                        all lint-enforced) and `announce-preference.ts` keeps
                        the rider's choice on the DEVICE, off by default. The
                        eight fields, the dropped
                        sensor that is not a zero, and the wake lock. ⚠️ Since
                        #423 it is an OVERLAY: four small OPAQUE panels over a
                        full-bleed world, in two tiers — power, cadence and
                        heart rate large, everything else smaller
                        (`fields.ts` §`ReadingTier`, which is about SIZE and
                        says nothing about what is spoken; that is #395). The
                        panels stay opaque because a translucent one has no
                        fixed colour to check contrast against, and changing
                        that is an ADR, not a CSS edit; and since
                        #285 the route in plan with the rider on it — north-up,
                        one path per unbroken run, and the wrapped fraction
                        that keeps a rider on lap two off the finish line.
                        ⚠️ It needs NO basemap and issues no request: it is a
                        projection of `RouteProfile.positions`, which the game
                        already holds. ⚠️ **Since #287 the elevation strip
                        shares that wrapped fraction** — it used to clamp, and
                        a reviewer who remembers the two deliberately
                        disagreeing is reading the old file. ⚠️ **Since #335
                        there are NINE fields on a ride the rider set a wind
                        for and eight on one they did not** — the wind reading
                        is last and absent rather than nought in still air, on
                        the `NO_READING` precedent, and "nine" is safe only
                        because the wind cannot change mid-ride. Since #2426
                        the Draft field (a room's or a solo ride's) shows the
                        SHELTER MARK while the rider is in the draft: an arch
                        over a filled pocket beside its label (`HudCore.tsx`
                        §`ShelterMark`, `aria-hidden`), a solid outline, and
                        "In the draft" on its line with the scale read after
                        it, visually hidden. ⚠️ ONE state: `room-ride.ts`
                        §`draftEvent`'s 10 % / 5 %, the room's from
                        `GameView`'s `inDraftRef` and the solo one from the
                        simulation, so the mark never flickers at 10 % and
                        never disagrees with the room's spoken cue. Seen and
                        not spoken (owner, #2421 item 3); never colour alone;
                        no motion; nothing outside the Draft field changes,
                        the power figure least of all (`draft.a11y.test.tsx`)
                        ⚠️ Upright from 51 rem wide the readings panel has
                        three columns beside the primary one, or under 60 rem
                        six under it if the window is a quarter taller than it
                        is wide (#5025, `theme.css` §"A WIDE TABLET HELD
                        UPRIGHT"); `browser/ride-upright-tablet.browser.spec.ts`
                        measures it at 1032×1376 and 834×1210, which
                        `OVERLAY_VIEWPORTS` does not have
    src/game/audio-cues.ts
                        the ride's non-speech sounds (#400) — every rule about
                        them, against `audio-port.ts`: off by default, audio
                        resumed only inside a press, a dropped power reading is
                        SILENCE and never a floor tone, the mute silences at the
                        port rather than at a flag, and a short sound plays only
                        with its sentence. `web-audio.ts` is the one file that
                        names `AudioContext`; `SoundControls.tsx` is the mute and
                        the volume a rider reaches DURING a ride (WCAG 2.2 SC
                        1.4.2). ⚠️ No dependency and no speech engine, and
                        nothing claims a sound beats the screen. Since #2055
                        `web-audio.ts` builds a master, a duck on music, and
                        music, effects and cue buses, set from `audio-mix.ts`
                        (`oyl.audioMix.v1`, taken from the two old keys the
                        first time): ⚠️ the volume is the BUS's gain and is
                        multiplied nowhere else, or it would be squared.
                        #2056 adds `applyMix()` to the port: it sets the buses
                        on a graph that exists and never makes a context;
                        #2058 adds `attachMusic()` (one media element source
                        per element, into the music bus) and `setMusicOn()`,
                        a ramp: the music bus is 0 whenever music is not playing.
                        #2059: every short sound while music plays ramps the
                        duck to `MUSIC_DUCK_LEVEL` and back after it ends
                        (`setTargetAtTime`, never a step; `music-duck.test.ts`).
                        Since #2219 *Mute sounds* is pressed while the master
                        mute (the header's, menu routes only) is on, and its
                        unmuting press clears the master before `begin()`.
                        #3306: a group ride cue has a sound per kind
                        (`GROUP_RIDE_CUE_SOUND`: one each for the twelve
                        events, the drop ride's urgent warning and its drop,
                        the coaching fade's one soft note and #3499's
                        coming-through (pull-off's step with a high note in
                        front) among them, one
                        shared by every correction; synthesised notes in
                        `web-audio.ts`, no audio file, cue bus).
                        `GameView` plays it on the frame it offers the cue's
                        sentence, so a sentence dropped from the window keeps
                        its sound; a quiet mark and a ride with no power
                        reading select no cue and sound nothing; a
                        walkthrough line plays the sound of the cue that
                        names its change (#3486,
                        `GROUP_RIDE_WALKTHROUGH_SOUND`); in *Quiet* every
                        cue offered still sounds.
                        `group-ride/cue-sounds.test.ts` reads every sound's
                        notes back off a fake context (`notesOf`) and rides a
                        scripted rotation; `group-ride-wiring.test.tsx`
                        §"#3306" the real ride. ⚠️ The shapes are drafts for
                        the owner's ear on a moving ride
    src/game/hud/climb-ahead.ts
                        a climb or a descent ahead (#399), read off
                        `RouteProfile.grades` with no new engine, from
                        `plan.ts` §`planProgress`'s WRAPPED position — so lap
                        two's climb is announced and lap one's is not
    src/game/hud/hud-layout-preference.ts
                        the panels a rider turns off and the HUD's text size
                        (#2079), kept on the device and read as a ride starts;
                        never the notices; the primary readings and the controls
                        are #2600's, in ride-chrome-preference.ts.
                        Since #2420 also how power is shown: the 3 s average
                        (the default; absent or unknown reads as it) or instant
    src/game/hud/ride-chrome-preference.ts
                        #2600: whether the ride controls hide until touched
                        (on by default; Settings turns it off) and which
                        panels are tucked away, written by the ride at each
                        tap; its own key, so the ride never rewrites
                        hud-layout-preference.ts. controls-reveal.ts FADES
                        them after 5 s with no input (owner ruling
                        2026-11-16; hud-surface.a11y.test.ts admits only
                        `opacity: 0` in the hidden state), then the actions
                        panel is clipped below the trainer's line; a hidden
                        control stays focusable and a tap that began hidden
                        presses none and tucks no panel. Held drawn while
                        paused, asking to end, a notice stands, the road is
                        not reaching the trainer, a lap race is finished, a
                        round's throw buttons or a read-only line is in the
                        actions panel (HudCore.tsx §controlsHeld).
                        panel-tabs.ts: tap a panel to tuck it to a tab, tap
                        the tab to bring it back, tablets only; each panel is
                        one control named "X panel, shown/hidden", drawn
                        while open only under keyboard focus. A reading one
                        panel lends another goes home when that one is
                        tucked (theme.css §"#2600");
                        browser/ride-chrome.browser.spec.ts measures it all
    src/game/hud/power-average.ts
                        the HUD's 3 s power (#2420): a time-weighted mean over
                        the ride's clock, fed by the frame loop AFTER
                        `advanceTo` took the raw reading; a gap is left out,
                        never a zero, and a meter not live has no average.
                        ⚠️ Display only: the power field, W/kg, the zone, the
                        focus readout and the spoken power (owner ruling,
                        2026-11-09) read it; the simulation, the trainer, the
                        recording, the totals, the zone time and the recent
                        graph keep the raw reading
                        (`power-shown-wiring.test.tsx` holds them identical)
    src/game/hud/totals-strip.ts
                        the whole ride's totals along the bottom of the road
                        (#2387), a rider's choice, off by default: the lap (a
                        loop's only), the route, To go, Avg speed, Energy (kJ,
                        never a load metric) and Climbed. To go and Climbed are
                        the tiers' own readings picked by key; Avg speed is
                        Distance over Moving and Energy the recorder's work
                        (`recording/totals.ts`). Drawn only on tablets: on
                        their side between the bottom panels, upright on the
                        actions panel (`theme.css` §"THE TOTALS STRIP" has the
                        measurements); not on phones, a ride with a mode, or
                        the demo
    src/game/hud/recent-trace.ts, RecentGraph.tsx
                        the last ten minutes of power and heart rate (#2078):
                        a fixed ring of 600 one-second slots, written from the
                        frame loop only when the ride's clock crosses a whole
                        second, a dropped reading a gap (`NaN`), never a
                        zero; the SVG is memoised on the count written, so it
                        is redrawn at most once a second
    src/game/hud/lap-splits.ts, LapSplits.tsx
                        a loop's lap splits (#2080): the lap in progress, the
                        last lap and the best, from the laps `courseLine`
                        returned and the recorder's lap time only, so they are
                        the saved ride's rows; the lap in progress's power is
                        the recorder's own average over it (#2263,
                        `RideSnapshot.courseLapAveragePower`); on a loop only,
                        in a race's standings' place and swapped with them, and
                        turned off in Settings as its own panel (`laps`)
    src/game/hud/look-ahead.ts
                        the next 2 km of road on the HUD (#2075, #2291): the
                        road a line at a FIXED scale (200 m of height across the
                        strip) over five grade bands of our own, each the
                        strip's full height with its own fill pattern;
                        the next climb is `climb-ahead.ts`'s own `slopeAhead`,
                        so the strip and the voice name the same one, and
                        `climbAhead` adds the climb under the rider and the top
                        of either (#2291). The same bands shade the whole
                        route's strip (`routeBands`) and colour the gradient's
                        digits (`gradeBand`, `HudCore.tsx`)
    src/game/hud/ClimbCallout.tsx
                        the climb callout (#2593), on by default, a rider's
                        choice in `hud-layout-preference.ts`: in the notice cell,
                        only when it is otherwise empty, `look-ahead.ts`
                        §`calloutClimb` — the strip's and the announcer's own
                        climb — within 500 m and then to the top; never on a
                        Delivery round. Its sentence is live only where the
                        HUD's one region does not say climbs
                        (`announce-preference.ts` §`climbsSpoken`), and held
                        for the phase, never the countdown. The road-ahead
                        strip's title (`Next 2 km`) is over its far top corner
                        and takes no height
    src/game/hud/delivery-announce.ts
                        a Delivery round through the HUD's one region (#1812,
                        ADR 0059): a delivery, a miss, a crash and the round's
                        end, ranked 5g in `announce.ts` and OWED until said, at
                        most one sentence per kind, so none is dropped and none
                        is said twice. A house is its place on the round ("the
                        3rd house"), never a name or an address (DL11). The
                        round's two HUD fields are `fields.ts`
                        §`deliveryReadings`, last and absent on any other ride.
                        Since #1816 *Score* and the round's-end sentence take
                        the round's score WITH its crashes
                        (`ride-round.ts` §`DeliveryRide.score`), never
                        `round.ts` §`RoundTally.score`, which counts
                        deliveries only
    src/game/hud/lap-race-hud.ts, src/game/hud/lap-race-announce.ts
                        a solo lap race on the HUD (#1904, ADR 0060): *Place*
                        (with `lap-text.ts` §`lapOfLaps` under it) and *Item*
                        (with a hit coming under it, outlined dashed: a shape,
                        never a tint), last and absent on any other ride; the
                        standings in a room's panel (`RaceStandings.tsx`, W/kg,
                        never watts, never a live region), every racer of a
                        solo field on it (#2328: eight lines, where a room's
                        window is seven) and past that the leader always
                        its first line (#1967). Its five sentences
                        are rank 5h, OWED as Delivery's are, the place at most
                        once every 10 s. `GameView` feeds `HudInput.lapRace`
                        on a ride running a race (#1906);
                        `browser/lap-race-hud.browser.spec.ts` holds the
                        layout on the HUD harness's stage, not in a real ride
    src/game/hud/group-ride-hud.ts, src/game/hud/GroupRideCue.tsx
                        an AI group ride on the HUD (#3305, ADR 0101 D-5).
                        **The role strip** is two fields in a lap race's two
                        places and under its class (a ride runs one mode):
                        *In line* (place of how many; under it the pull's
                        countdown ONLY while the rider is on the front, else
                        the gap to the wheel ahead; **or the rider's seat,
                        *Your place 4 of 8*, where the rules' seat is not
                        the place shown**, #3622; **or how far off the
                        rider's turn is, *Front in 2 riders · ~50 s* and
                        *You're next · ~20 s***, #3655: domain
                        `riderTurnAhead` through `GroupRideHud.frontIn`, for
                        a rider on a wheel inside the 2 m gap band who has
                        not sat in, heard in words through
                        `HudReading.detailSaid`, and never live; the
                        countdown follows a pull length the rider changes,
                        #3631) and *Group* (the group's
                        speed now; with the rider on the front, the speed
                        the line is asked to ride, never their own, #3543;
                        under it the average chosen). With no
                        power reading both values are a dash, never a zero.
                        **The cue line** is one sentence per kind of domain
                        `CUE_KINDS` (`GROUP_RIDE_CUE_TEXT`, a record, so a
                        kind without one is a type error; ⚠️ every sentence
                        is the owner's to approve), a labelled notice drawn
                        as the AI pacer's line, on the HUD for 8 s of the
                        group's clock. `line-up` (#3655) is said for one
                        pull change a turn, the one that makes the rider
                        third (domain `CUE_LINE_UP_SEAT`), in a line of six
                        or more (`CUE_LINE_UP_LINE_LEAST`), which keeps the
                        ride under `CUE_CEILING_PER_MINUTE`. `ride-group.ts` steps domain
                        `stepCues` on each tick's rotation and the view it
                        read (`GroupRideTick.line`) with the rider's power
                        (no reading, no cue) and keeps the last cue;
                        `groupRideStrip` builds the strip. The sentence is
                        offered to `announce.ts` ONCE, as `group-ride-cue`
                        (rank 5d′: below every safety and workout sentence,
                        above a lap and every reading; follows the
                        announcement setting): behind a higher sentence it
                        is dropped, never queued, and stays on the line.
                        The countdown is never offered.
                        `group-ride-hud.test.tsx` rides a scripted rotation
                        (domain `./group-ride-line-testing`) through the
                        real selector onto the real HUD and screens every
                        sentence; `browser/lap-race-hud.browser.spec.ts`
                        §"#3305" holds the layout (`?group=ride`).
                        **A group ride keeps the rider's arrangement**
                        (#3495): with focus chosen the readout adds a row,
                        *In line*, *Group* and the draft
                        (`focus-readout.ts` §"A group ride's row"), and the
                        totals strip is drawn where chosen (not upright);
                        only a room, a round and a lap race hold the full
                        one (`HudCore.tsx` §`holdsTheFullArrangement`).
                        `ride.html?group=ride` starts a real one, measured
                        by `ride-hud-group.browser.spec.ts` §"#3495".
                        **Coaching levels** (#3422, ADR 0101 D-5.7): domain
                        `CUE_LEVELS` handed to `startCues`, the table
                        `CUE_LEVEL_KINDS`; learn fades to remind after
                        `CUE_FADE_CLEAN_ROTATIONS`. In Quiet there is no cue
                        line: the *In line* field is labelled with the role
                        (`GROUP_RIDE_ROLE_TEXT`) or the cue's word
                        (`GROUP_RIDE_QUIET_CUE_TEXT`), carrying the cue
                        `GameView` offered the announcer that frame.
                        **Off the front** (#3493, role `off-the-front`) at
                        every level: *In line* reads *Ahead*, the cue line
                        holds `GROUP_RIDE_AHEAD_SENTENCE` (Quiet too), and
                        *Pull off left* says `PULL_OFF_AHEAD_SENTENCE`
    src/game/hud/standings-room.ts, src/game/hud/standings-follow.ts
                        the room a race's standings have on a tablet (#2599):
                        the list is as tall as the whole lines that fit above
                        the actions panel less the owner's 16 px, and scrolls
                        under a finger where that is short, opening on the
                        rider's own line. #2837: hidden (#2600), the actions
                        panel is its trainer's line, and where standings are
                        drawn theme.css §"#2837" moves that line to the
                        stage's bottom edge as the panel closes, so the list
                        GROWS into the room the controls stood on and gives
                        it back when a touch returns them. The room is read
                        off the page — the panel's box as drawn — on an
                        event of the layout's (a resize, a class or style, the
                        HUD's `data-oyl-controls`, the end of the panel's own
                        animation or transition), ⚠️ never on a frame. While
                        the controls are DRAWN the room is #2599's: they are
                        held drawn by a notice, a held item (ADR 0075 D-5)
                        and a finished race (`HudCore.tsx` §`controlsHeld`).
                        `browser/lap-race-hud.browser.spec.ts` §"#2837" and
                        `ride-chrome.browser.spec.ts` §"#2837" measure it
    src/game/landform.ts
                        the ground beside the road (#458) — built from the SAME
                        centreline and normals as the road, so its innermost
                        column IS the road's edge (no crack at distance 0 or
                        across a loop's wrap); the road's own height plus a
                        seeded, stateless lateral profile and a cross-slope that
                        follows the gradient, so a climb is a hillside; the three
                        rules that keep it out of the carriageway (the clear
                        band, the fold on a bend, the clearance from any other
                        stretch of road); and the hills on the horizon. ⚠️ **It
                        replaced a flat quad the renderer drew at the rider's
                        height, and a reviewer who remembers
                        `GROUND_RADIUS_METRES` is reading the old file.** The
                        ground is LIT and WRITES DEPTH since #458;
                        `three-renderer.ts` §`TerrainBelt` says why both.
                        ⚠️ Since #469 its four arrays — and `waterways.ts`'s
                        surface — are LENT: the next build writes over them,
                        the renderer throws on a stale one, and a test or
                        harness that holds two frames takes
                        `frame-testing.ts` §`retainedFrame` first. Comparing
                        two frames' arrays without it compares one array
                        with itself and passes. ⚠️ Since #1547 the relief is
                        held to `RELIEF_SLOPE` × the distance to mapped
                        built-up land (`land-class.ts` §`builtUpDistances`),
                        so a mapped town is level with the road; the mask is
                        a REQUIRED argument of `terrainCorridor` and
                        `terrainHeightAt`, `NO_LAND_CLASS` passed explicitly.
                        ⚠️ **Since #1996 a later pass of a road reads its
                        earlier pass's relief** (§`reliefFields`, sides swapped
                        where it runs the other way), so changing pass at an
                        out-and-back's turn changes no hill in view; the other
                        pass's ground is sunk out of sight with the turning
                        point closed round the road's end (§`retracedRoles`),
                        or drawn 1.5 m under where it only lies alongside
                        (#2469).
                        ⚠️ Since #4970 no ground lies over another stretch of
                        the drawn road: `clearReach` keeps only the COLUMNS off
                        it, so §`sinkUnderRoads` lowers every corner of a
                        triangle that lies over a road's edge to 0.5 m under
                        it, each by its own height, lets the ground back up
                        from there at a slope, and lowers what is a wall even
                        so. Only heights move, never the road's edge or its
                        verge's foot. Where the road over it is the road's own
                        later leg, no ground lowered would uncover it (#4982):
                        that is `terrain.ts`'s to draw clear (#4986), and
                        §`bedEdge` closes the bed of a leg it does not draw,
                        which was a hole in the ground beside the road. ⚠️ A
                        turn back of about 168° or more at 10 % still has its
                        later leg over the ridden road on some frames, as
                        before.
                        `TerrainMesh.sunken` says a frame did, and there a wall
                        or fence takes a sheet as its own only within 0.5 m of
                        its planned height. `road-uncovered.test.ts`.
                        ⚠️ Since #4599 no quad is drawn between two sheets of
                        that ground — a sunk row and a drawn one, or turned
                        rows and a row that is not their anchor.
                        `TerrainMesh.undrawn` names the row pairs; the
                        frame's index list is then LENT, with those quads
                        emptied, so the renderer compares the pairs and not
                        the array (`TerrainBelt.update`); and a reader that
                        walks the mesh's quads by row (`groundTop`,
                        `ground-blob.ts`) skips them, or it stands scenery
                        on ground that is not drawn. ⚠️ Only a byte of 1
                        there is a pair left out: a higher one draws its pair
                        and says that a riser, an upright strip, stands in
                        its unused slots and fills the step between the turned
                        ground and its anchor's (§`undrawnPairs`). Left open,
                        that step was a hole in the view 15 m ahead. Most of
                        it is gone before that: §`meetAnchor` brings the
                        turned ground to its anchor's height at both ends.
                        ⚠️ **Since #4703 a row's columns can stand OFF its
                        cross-section outside a fan.** In a frame that holds
                        two passes of one road and ends on drawn road, the
                        corridor's LAST row is laid along the edge the nearer
                        pass's ground ends on (§`joinFarEnd`), up to 90 m past
                        its own cross-section, to close the wedge between the
                        two legs. `TerrainMesh.joined` says so, set by the
                        join itself, and §`fannedPairs` flags the last pair
                        from it, so the ground readers ask that pair wherever
                        the point is. ⚠️ Read the flag, never the vertices: a
                        Float32 row 20 km from the origin is off its own line
                        by more than any allowance, and the first form of
                        this took every far road for a joined one. From 167°
                        down some of those quads are turned over and draw
                        nothing (the docstring has the areas). A moved
                        column's bare-ground byte is read where it now lies.
                        A frame with one pass is built as it was. In such a
                        frame `clearReach` also takes a sheared far road's
                        verge where it really stands (§`vergeShare`) and ends
                        the corridor's last stretch square
                        ⚠️ **Since #4594 a seam lies between two legs, never
                        past the END of a drawn one** (§`runEndHold`), nor on
                        the side leading away from a road drawn on top of the
                        row's own (§`awaySide`). Taken for a seam, such a line
                        held a whole hillside to the road's height on some
                        frames and not the next: 9 m, up and down, on the way
                        to a turnaround. Past its road's edge the far pass's
                        ground lies 3 cm under its own height, so two passes
                        level with each other do not depth-fight
                        (§`FAR_PASS_UNDER_METRES`). Against the corridor's FIRST
                        row that hold is let go over 40 m, and the ground the
                        corridor starts on is run on 25 m behind it, under the
                        pass being ridden (§`runOnBehind`, `TerrainMesh.ranOn`):
                        just after a turn that row is beside the rider, and its
                        bare edge showed. `turnaround-hills.test.ts`
                        ⚠️ **The corridor's points near a turn are put at whole
                        steps from its tip, and since #4594 the far ones at
                        whole 10 m steps** (`terrain.ts` §`steadiedAtTurns`):
                        at 2 m steps they slid with the rider, and the ground
                        held between the two passes with them. A turn is found
                        out to 10.5 m between the passes (#4605), which is as
                        far as the far pass is moved. Such a frame hides no
                        pass, so the corridor says it is at a turnaround
                        (`RoadCorridor.steadied`) and no seam is taken past
                        its start there either, once the rider has turned
                        round. Before that the line to the corridor's end keeps
                        a bank off a hairpin's far leg
                        ⚠️ Since #2149 a sharp bend's inside, where the fold
                        stops the rows short of the bend's centre, is closed
                        on one point (`closeFans`): within the clear band
                        only, and in the band just past each row's end, which
                        every quality rung draws
                        ⚠️ Since #4065 a horizon segment is lowered to the
                        sea's level, and its ridge hazed to the horizon's
                        colour, by the share of its line past the ground that
                        the mask calls open water (`horizonSea`), so the
                        map's sea runs to the horizon, not to a hill. Past
                        its tiles' end open water runs on by the stretch of
                        it held before them, whole at 160 m; an open-world
                        mask's `unknown` inside its `covered` buffer is land
                        (its far banks ran every river on); and the lines are
                        walked once a 5 m place of the camera, not a frame. `horizonRelief` takes the
                        mask and the camera, and `horizonTop` is the one crest
                        the ring draws and the browser probe aims at. The
                        realistic crest floor (#544) still holds it at 5°,
                        and since #5026 it brings the whole ridge DOWN to 5°
                        too: at the foot of a long climb the route's own
                        heights stood it 26 to 44° high, over the whole sky
    src/game/waterways.ts
                        water and bridges (#459) — a stream at every valley
                        floor of the route's own elevation, a lake beside a
                        long level stretch the road climbs out of, the channel
                        and lake beds the landform is cut to, what the scenery
                        may not stand on, and the bridge's parapets, slab and
                        abutments. ⚠️ The deck is the ROAD, unchanged, and the
                        grade a trainer is sent there is the route's — a test
                        rides the gradient session across it. No culverts and
                        no tunnels, and the file says why. Since #2658 also
                        the map's lakes, sea and wetland beside the road, from
                        the ride's land mask, and no invented lake where the
                        map was read: `waterways(profile, seed, land)` takes
                        the mask, and every caller passes the ride's. Since
                        #2659 a bridge wherever the map's rivers, streams and
                        canals (the mask's `waterLines`) cross the road, and no
                        invented one where the map was read.
                        Since #2754 a mapped lake keeps its run's shores
                        sample by sample (`LakeShores`, each the middle of
                        three), its near shore as close as 8 m
                        (`MAPPED_LAKE_NEAR_METRES`), not its run's medians.
                        ⚠️ Its drawn water can still lie over the map's land,
                        so since #2728 `onOpenWater` (the drawn water, not the
                        mask's) drops a mapped footprint over it and draws
                        nobody on it. ⚠️ Since #3595 a footprint's or a
                        lot's WHOLE outline is read against it, every
                        `OPEN_WATER_STEP_METRES`, wherever `openWaterNear`
                        finds water close enough to meet it — not only its
                        corners. Since #2974 a water line of any kind
                        that runs BESIDE the road is a channel (a `Lake` with
                        `channel` set, `CHANNEL_SHAPES` by kind, its water
                        following the road), laid on the frame's drawn ground
                        where the columns cannot cut it; a ditch or drain is
                        never bridged (`BRIDGED_WATER_LINE_KINDS`). Since
                        #4348 a channel ends where a crossing's bank begins
                        (`onCrossingBank`): its water follows the road, so a
                        channel run on past the bank's top stood over the
                        falling ground. Its pieces count once against
                        `MAXIMUM_CHANNELS`.
                        Since #4065 a mapped lake's water lies under the
                        road beside each sample (`LakeShores.level`), not
                        its run's lowest; its far shore reaches the ground's
                        last column (`MAPPED_LAKE_FAR_METRES`); water that
                        begins anywhere on the ground is looked for
                        (`MAPPED_WATER_REACH_METRES`); a run is judged by its
                        whole length across open water and wetland, each
                        open-water piece drawn
                        (`MAPPED_LAKE_MIN_PIECE_METRES`); and a lake's water
                        is drawn on the ground turned round a turning point
                        (`TerrainMesh.turned`, `TURNED_ROW`). And the relief
                        may fall but not rise on the mask's `water` where no
                        lake is drawn (`landform.ts` §`onMappedWater`).
                        Since #4072 the land between the road's edge and a
                        mapped open water's near shore falls straight to
                        its water (`stripCeiling`), where that strip is at
                        most `MAPPED_STRIP_METRES` wide, letting go over
                        `MAPPED_STRIP_RELEASE_METRES` more. ⚠️ Not a bank
                        as wide as the strip: that broke #2761's lots,
                        #3122's turnaround seam and #2658's town shore.
                        ⚠️ Since #3105, on an OPEN-WORLD view only, the
                        map's water under the road and on both sides of it
                        is one crossing as wide as that water
                        (`waterUnderRoad`, `Crossing.halfWidth`): its bed,
                        banks, surface, deck, abutments and approaches lie
                        `crossingWiden` further out, and a deck is at most
                        `BRIDGE_MAX_PIECES` pieces. A route's crossings are
                        its water lines' alone, as before.
                        Since #4452 a deck longer than
                        `PIER_FREE_DECK_METRES` (40 m) stands on piers
                        (`deckPiers`): one at the end of each equal bay of
                        about `PIER_SPACING_METRES`, at most `PIER_MAX`,
                        plumb under the slab's own straight piece, its top
                        inside the slab and its foot in the bed. Boxes of
                        the belt's stone, but NOT in `bridgeParts`:
                        `bridgePiers` hands them to `scene.ts` §`water`,
                        which adds them LAST, after every deck, its ends,
                        the mapped spans' parapets, the roads crossing
                        over and under and the side streets' decks, in
                        the boxes those leave.
                        Since PR #4428 a parapet and its coping run on to
                        meet the next piece's round the OUTSIDE of a bend
                        (`deckPieces`, `joinReach`): square-ended boxes
                        left the outer wall open in a wedge at each join.
                        No box more; a deck's two ends stay square
    src/game/mapped-spans.ts
                        the mapped bridges and tunnels an open-world ride is
                        on (#3105): the stretches of the view along a street
                        graded `bridge` or `tunnel` (`riddenSpans`, by
                        geometry from `WorldCorridor.streets`, parallel to
                        the road within 30° so an overpass is not the road's
                        own) carry the stream bridges' parapets for the whole
                        span and a concrete portal at each tunnel mouth; a
                        side street's bridge gets a parapet along each edge
                        (`sideDeckParts`). ⚠️ All in `BridgeBelt`'s 128
                        boxes, no mesh or draw call of its own; the deck is
                        the road at the road's level (flat until #2899), so a
                        trainer's grade there is the route's. Portals, side
                        decks and the widened crossing are open-world only
                        (`scene.ts` asks where the profile is anchored).
                        Since #4451 a ROUTE ride draws its mapped bridges'
                        parapets too, on the route's own heights
                        (`routeBridgeSpans`: found a 1.28 km block at a time
                        on the odometer, so a route of any length and a
                        loop's every lap; bridges only, no portal). On every
                        view a piece is cut in two or three where the road
                        bows off its chord by over 0.1 m in plan or height
                        (`SPAN_BOW_METRES`), its wall is carried 0.3 m into
                        the ground (`SPAN_FOOT_METRES`), and the spans are
                        handed to `roadside-safety.ts` (`withSpanParapets`,
                        `ParapetSpan.level`): no guard rail or marker post
                        along one, and no approach rail to one
                        (`mapped-spans.route.test.ts`)
    src/game/street-grades.ts
                        which grade the road is on, for `mapped-spans.ts`,
                        and what passes under it (#4821). A bridge counts
                        only where no ground street running with the road is
                        nearer by over 0.5 m, so a parallel bridge walls
                        nothing. `clearRunsUnderRiddenBridge` takes a
                        through way on the ground, crossing over 4 m inside
                        both ends of the ridden bridge with no vertex of
                        either on the other, off the junctions of
                        `cross-streets.ts` and `nearby-streets.ts`. Since
                        #4832 a line that ends near the bridge is followed
                        over the line that carries it straight on
                        (`carriedOn`: a tag change, a tile's edge) before it
                        is taken for a T, and a traffic signal on both lines
                        is a junction. Since #4841 that line may be on a
                        bridge of its own, and is never a mapped pedestrian
                        crossing of the ridden road itself. Since #4863 an end
                        beside the bridge that the map ran past a reading
                        budget at leaves the wall whole (`WayOn`): it was a T.
                        ⚠️ Its header lists what the map cannot
                        tell apart, and why `cross-streets.ts`
                        §`routeBridges` reads other distances: read it before
                        changing either
    src/game/parapet-mouths.ts, wall-gaps.ts
                        where the ridden road's walls are left open (#4821):
                        for each side, the stretches a drawn side road's
                        triangles, a footway, a zebra, a driveway or a level
                        crossing reaches the wall at, 1 m wider each way
                        (`MOUTH_CORNER_METRES`), a length of wall under 4 m
                        beside one opened too. `scene.ts` §`openAtMouths`
                        cuts all three walls (`waterways.ts` §`deckPieces`,
                        `mapped-spans.ts`, `overpasses.ts`) and what a guard
                        rail ends at (`roadside-safety.ts` §`wallsOutside`)
                        by the same `WallGaps`. A guard rail also stops at a
                        footway's, a crossing's and a driveway's opening, on a
                        bridge or off it (`somethingJoinsAt`, #4832). ⚠️ **A new thing that joins
                        the road goes in the list `openAtMouths` is handed**,
                        and a new wall is cut by `waterways.ts`
                        §`wallLengths`, which places a gap on the wall's own
                        line and not at its distance: round a bend the two
                        are up to a metre apart. Same boxes, same call, no
                        frame with nothing joining changed at all
                        (`parapet-mouths.test.ts`, whose last cases hold it
                        over every fixture ride)
    src/game/open-world/water-mask.ts
                        an open-world ride's real water as the land mask the
                        scene reads water from (#3105), from the planned
                        tiles' `water` cells and the water lines through each
                        tile, each read once (`tile-plan.ts` §`TileWater`). ⚠️ **Water and
                        its wetland only**: every other class reads
                        `unknown`, so no placement rule changes; `covered`
                        is true only within 200 m of real water
                        (`REAL_WATER_BUFFER_METRES`), which is what drops an
                        invented stream or lake beside it; no mask at all
                        where no tile holds water, and the same object until
                        a tile that holds water is planned or let go
                        (`WaterMaskKeeper`). `session.ts` hands it to the
                        road (`OpenWorldRoad.water`) and `GameView` to the
                        scene as `landClass`; `real-water.test.ts` rides it
    src/game/mapped-pools.ts
                        the map's swimming pools and fountains (#2974), round
                        the camera, as lighter water and a stone coping in the
                        water's one mesh, marked by shore weight; no draw call
                        added. Since #4357 each is laid on the ground the frame
                        draws under its WHOLE footprint (`poolProbes`: its
                        outline, its coping's outer edge and across its water),
                        the outline read every frame and the rest when that
                        moves or on the pool's turn of eight; none is drawn
                        standing more than 3 m over that ground
                        (`mapped-pools-footprint.test.ts`)
    src/game/settlements.ts
                        places, not houses (#460) — villages and farmsteads on
                        level, low, dry stretches of the route, each building
                        facing the road at one setback; five kinds of building
                        (a house from the pack, and a barn, a church, a row of
                        shops and a shed built from numbers in `buildings.ts`
                        and painted by `three-renderer.ts` §`STRUCTURE_STYLE`);
                        walls, hedges and fences along the fields; blank
                        signposts. ⚠️
                        **`building` is not a scatter kind since #460**, and a
                        reviewer who remembers six `SCATTER_KINDS` is reading
                        the old file: `StructureKind` and `SCENERY_KINDS` are in
                        `scatter.ts`, and the frame carries the structures FIRST
                        on a budget of their own (`QualitySettings.structureItems`).
                        Since #1550, `lotsAt`: houses (shops every fifth plot on
                        commercial land) along the route's road where the land
                        is mapped built-up and no mapped footprint stands —
                        every corner on built-up land, never on wood, water or
                        park, nothing where no tile was read. ⚠️ Since #3595
                        a lot or a mapped footprint whose ring meets ANY mask
                        `water` cell is dropped, between its corners too
                        (`land-class.ts` §`ringMeetsWater`: every cell the
                        ring's box reaches, at most `RING_WATER_MAX_CELLS`),
                        and one whose outline meets the drawn open water
                        (`onOpenWater`, above) — corners on each bank of a
                        narrow river built a house across it. Since #1637 none
                        where the urban class is `city-centre`: there
                        `footprint-buildings.ts` §`terracePlans` plans 3–4
                        storey terraced shops at the press, edge to edge,
                        drawn with the mapped buildings. Since #1566 a
                        village is laid out by plot — a row of shops and a
                        main-street block either side of the crossroads,
                        houses toward the ends, no neighbour alike in shape,
                        model or paint (`everyVillagePlot`), a lot's shape by
                        the same rule — and each house and block carries the
                        #1585 model (`ScatterItem.house`) the realistic world
                        draws it as (`three-renderer.ts` §`VillageHouseBelt`:
                        one call, in view, nearest first, inside the 23 040
                        term after every structure no model stands for;
                        `levers=-village-models` is its pair). ⚠️ Since
                        #2761 no lot where the ground under it falls more
                        than its 0.6 m foundation (`LOT_MAX_GROUND_RANGE_METRES`),
                        and every building drawn as its kind is lowered onto
                        the lowest drawn ground under its corners, by at most
                        its foundation, or dropped (`landform.ts`
                        §`standingOnGround`, `groundedFootprintOf`): houses
                        stood on stilts above falling ground by a shore.
                        ⚠️ **Since #4774 a wall, hedge or fence FOLLOWS THE
                        SLOPE**: it stands at the middle of the line between
                        the ground under its two ends (§`standingOnGround`'s
                        `runs`, §`runAlong`, `settlements.ts`
                        §`BOUNDARY_RUNS`) and its belt shears it by that
                        line's slope (`three-renderer.ts` §`ScatterBelt.update`,
                        §`shearAlong`), so each end meets its ground and the
                        next piece's end, uprights plumb, and none is left
                        out for a slope (#4740 lowered a piece onto its lower
                        end and dropped it past 0.6 m: a wall stepped down a
                        hill, and at bends a piece came and went at the
                        limit). An end over no ground, or more than
                        §`BOUNDARY_STEEPEST` off its middle (another leg's
                        sheet at a hairpin), is no evidence, and the piece
                        runs straight on through its middle, but is LEFT OUT
                        where that end would hang above a lower sheet.
                        ⚠️ **Since #4907 a PLANT, rock or post does not follow
                        the frame's ground at all**: its height is asked of its
                        place, `settled-ground.ts` §`settledHeightAt`, the
                        ground as drawn with the rider 20 to 45 m short of it
                        (`landform.ts` §`groundBuiltAside`), one for the ride,
                        or one a pass where two passes run within 60 m of it at
                        two heights. Following the frame, trees by the Central
                        Park loop rose and sank by up to 9.5 m every few metres
                        ridden. The frame still decides WHETHER one is drawn.
                        ⚠️ So where a frame draws another leg's ground there,
                        far off, a plant may stand over it or in it: read the
                        height off the plant and never off that frame's ground.
                        An open-world ride has no road known ahead: since #4894
                        its plants stand on whichever of the frame's sheets is
                        nearest the height they were planned at (§`sheetNearest`),
                        and not on the highest, which is another leg's for a
                        frame or two on a tight bend. ⚠️ Under that leg's ground
                        a low plant is hidden, as the walls beside it are and as
                        some of a route's plants are: accepted on #4894, and
                        `own-sheet.test.ts` holds how many. ⚠️ And no frame but a ride's first asks for a
                        whole view's ground (#4919): a plant 670 m inside the
                        box a late map is kept out of keeps the ground it had
                        (§`Unmapped`: by the plant and not by the stretch,
                        whose ground runs on out of the box), and the grounds
                        past a finish are built one a frame from 100 m short
                        of it (§`settlePastTheFinish`), and since #4810 those a
                        village's houses are decided on from 100 m before it is
                        in view (§`settleHousesAhead`), in frames that built
                        none for a plant. `settled-ground.test.ts`.
                        ⚠️ Since #4882 it stands on its OWN leg's ground, the
                        sheet by the height it was planned at, where another
                        leg's comes over that, or failing one the lowest over
                        it (§`ownGround`): on bends of 14 m
                        a sheet did for two frames in ten, and fences 65 m
                        ahead blinked. And an end behind the line the frame's
                        ground starts on hangs over nothing (§`endGround`).
                        ⚠️ The line the ground itself ends on is ground
                        (§`groundAtEnd`, #4863): a field's fence stands on it
                        where a route starts, and blinked. So it is where
                        another stretch's ground lies under that line, and
                        the higher is drawn on. A dip under its
                        middle deeper than §`BOUNDARY_FOOT_METRES` (0.25 m:
                        the chain-link reaches 0.29 m below its point, every
                        other shape 0.4 m, `boundary-shapes.test.ts`) lowers
                        its higher end. ⚠️ **The slope is a number BESIDE the
                        frame's scatter** (`port.ts` §`SceneFrame.scatterSlopes`,
                        lent storage, in the list's order), which a belt
                        finds by the item itself (§`slopeAt`): a field on
                        `ScatterItem` is one more shape of item in a frame's
                        scenery, and the renderer's reads of an item's place
                        then allocate every frame (`mapped-blobs.test.ts`
                        §"allocates nothing"); asking the ground again in the
                        belt allocates a number a height read. ⚠️ Lent: a
                        frame's slopes are the next frame's once it is
                        built, as its ground is. A sheared piece's top is
                        lit as if level, and its end faces and the front and
                        back of its posts as if they leaned (three turns an
                        instance's normals by its matrix's columns).
                        ⚠️ Since #4810 the ground half way to each end is read
                        too, and a dip there lowers that end as one under the
                        middle does (§`overDip`): beside a tight bend a hedge
                        whose ends and middle were on the bank had a point 2 m
                        over the grass, 21 m from the rider.
                        `boundary-ends.test.ts`;
                        the view's own hand-off is the browser gate's
                        (`game.browser.spec.ts`, §`slopedSceneryOf`): the
                        stylised world's in the required run
                        (`settlement.slopedDrawn`), the realistic world's
                        in the nightly one (`slopedDrawnRealistic`)
                        ⚠️ **Since #4775 a village plot's HOUSE MODEL has a
                        level floor on a footing** (§`footedOn`,
                        §`footedFloor`, `settlements.ts`
                        §`groundedFootprintOf`, §`modelFootingOf`): a model
                        is 18 m to 24 m long with nothing under it, and
                        stood on the ground under its point its far corner
                        hung up to 2.5 m over air, or was 3.8 m in a rise.
                        Its floor is on the lowest ground under its corners
                        while that buries its DOOR END no more than 0.3 m
                        (`house-footing.ts` §`HOUSE_CUT_METRES`) and, a
                        house, its BACK no more than 0.9 m
                        (§`HOUSE_CUT_BEHIND_METRES`: a house's ground floor
                        is 1.0 m over its base, a shop's is on it), and its
                        low side stands on a footing: every edge of the
                        model on `y = 0` under a wall carried straight
                        down (§`withHouseFooting`, §`HOUSE_FOOTING_METRES`),
                        in the model's own mesh and price
                        (`three-renderer.ts` §`VillageHouseBelt`), so no
                        draw call. A plot whose PLANNED ground would put
                        more than 1.7 m of footing under a corner, or more
                        than 0.6 m under the door end
                        (§`HOUSE_DOOR_FOOTING_METRES`), is its kind, the 9 m
                        house (`settlements.ts` §`modelStands`,
                        §`MODEL_PLOT_MARGIN_METRES`): 29 of 113 plots on the
                        five made-up routes of the issue. ⚠️ **Never left
                        out by a frame**: where the drawn ground is not the
                        ground a plot was planned on (a way out of an
                        open-world junction), the floor stays within the
                        footing's reach of the lowest ground and the uphill
                        side is cut in deeper; left out, 17 of one frame's
                        57 models went and came back. ⚠️ **Since #4810 a
                        house on a hillside STAYS, on a stone base.** The
                        base reaches 4 m under the floor (`buildings.ts`
                        §`HOUSE_BASE_METRES`), always whole and mostly in
                        the ground, under a house model
                        (§`withHouseFooting`), a building with none
                        (`buildings.ts`) and the stylised world's house
                        files (`three-renderer.ts` §`onItsBase`). On a model
                        it is coursed stone from numbers, no texture
                        (§`withHouseBase`: a vertex whose `u` is past
                        `house-footing.ts` §`BASE_UV_FROM` is in metres), in
                        the mesh the house already is. Twelve steps carry
                        the model's own on down (`buildings.ts`
                        §`DOOR_FLIGHT`); the 9 m house has a wedge there,
                        all its triangle budget leaves, and each stylised
                        house has them from the door its file has
                        (`scenery-models.ts` §`SceneryModel.door`). The 2 m
                        and 0.6 m
                        above are what a plot is PLANNED on and did not
                        move. ⚠️ **A plot along a way out is asked again on
                        the ground of the road being RIDDEN**
                        (`settlements.ts` §`plotOnRoad`, once a road): one
                        floor over the highest of it, a base down to the
                        lowest (§`floorOverAll`), or EMPTY where that needs
                        more than 3.7 m or a door more than 2.45 m up
                        (§`doorRiseOf`). At one crossroads 62 of 73
                        buildings stand, where 45 did with no base. The
                        price is at a junction choice: the plots of the
                        street left that the new road's ground does not hold
                        go, 150 m off at the nearest. ⚠️ **Since #4928 a
                        building there with NO model stands on that footing
                        too** (`settlements.ts` §`footingOnWay`: the 9 m
                        house, the shops, the church, the barn, the shed;
                        the 4 m of base is under all five), read off each
                        frame's ground and never planned EMPTY: only one in
                        another building's place, where two streets meet,
                        is left out where the ground falls more than 1.2 m,
                        as every one was, and one of two that would both go
                        stays (`scene.ts` §`crowdedOnWays`). Along the road
                        ridden they stand as they did. A lot's front porch
                        goes down the same 4 m (`buildings.ts` §`LOT_PORCH`). ⚠️ And a route's house
                        has ONE floor height a pass, as a plant has
                        (`settled-ground.ts` §`settledHeightAt`, `house`):
                        off each frame's ground one went 1.8 m up and down
                        again in view. ⚠️ Where a road winds back beside
                        itself the ground drawn from further back was up to
                        19 m over or under that floor: the floor is then
                        over ALL of the ground seen (§`houseFloorOn`,
                        §`floorOverAll`), and the plot is EMPTY for the pass
                        where the base cannot reach it or another leg's
                        sheet ends within 6 m (§`SHEET_ROUND_METRES`): 35 of
                        154 plots on ten such roads, none of a straight
                        one's. The front path of a house raised past a
                        doorstep is walked only as far as the foot of its
                        steps, and has no holiday piece at its end; a raised
                        shop's, which has no steps, is walked to its door
                        (#4949). An empty
                        plot has no front path in `SceneFrame.streets`,
                        nobody on it and no holiday piece at its door
                        (`streets.ts` §`withoutEmptyPlots`); what is
                        planted, and what litter lies, still reads the
                        street with every path, so neither moves as a plot
                        empties. `house-footing.test.ts`,
                        `house-steps.test.ts`, `open-world/ways-out.test.ts`
    src/game/late-scenery.ts
                        a corridor that arrives after the ride has started
                        (#4408, ADR 0116): planned in idle time, four
                        milliseconds at a time, through the planners the press
                        runs in one go, and taken up once, less a box round the
                        rider (`world-data/corridor-outside.ts`,
                        `LATE_SCENERY_CLEAR_METRES` past the road ridden
                        meanwhile), so that no frame changes. ⚠️ **A planner the
                        press runs is written as `…Steps`** (`steps.ts`) with
                        its old name over it: a new one with a long loop needs
                        the same, or a late corridor holds a frame. A cache the
                        first frame would fill is filled in `lateScenerySteps`,
                        and so is the street map's, which a render would
    src/game/land-class.ts
                        what the ground is where map data was read (#1546) — a
                        sparse 5 m mask built ONCE at the press from the ride's
                        corridor, `SceneInput.landClass`. ⚠️ **Every placement
                        rule reads it**: no procedural site touching covered
                        land (`settlements.ts` §`siteOnMappedLand`, and its
                        street), no tree, shrub or rock on built-up land or
                        water, no field boundary off field ground. Absent is
                        `NO_LAND_CLASS`, today's world, item for item. Since
                        #1547 it also carries each cell's distance to
                        built-up land, which `landform.ts` levels by.
                        ⚠️ Since #2728 its polygon pass is budgeted per
                        covered tile (`LAND_CLASS_WORK_PER_TILE`), not per
                        corridor: a long coast ride spent the old fixed
                        budget half way and drew the sea after it as grass.
                        Since #1542 the countryside is read off it: a wood
                        planted throughout with a broadleaf edge, hedgerow
                        trees and open pasture on farmland, specimen trees
                        in a park (`scatter.ts` §`landPlanting`); field
                        boundaries along farmland's EDGES, not the field
                        grid (`settlements.ts` §`landEdgesAt`); stones on
                        pasture and a wood's floor. No new kind or shape.
                        The roadside hedge on mapped farmland is low and
                        broken (`settlements.ts` §`roadsidePiece`), rocks
                        small and set back (`scatter.ts` §`STONE_SCALE`).
                        Since #2685 a park is planted by the kind that made
                        it park (`land-class.ts` §`ParkLook`, a second
                        sparse layer, not a class): a golf course's trees
                        in stands, a few on a cemetery or playground, none
                        on a pitch, meadow on a nature reserve.
                        Since #2662 a seventh class, `bare` (sand, rock,
                        ice, an airfield, a pier), between built-up and
                        farmland: nothing grows on it and no field is
                        fenced across it (`land-class.ts` §`nothingGrowsAt`).
                        Since #2700 the mask keeps what bare ground is made
                        of (`BARE_SURFACE_OF_KIND`), and the ground draws
                        it in its own colour, not the grass's
                        (`three-renderer.ts` §`bareGroundTints`): no new
                        vertex attribute. Since #4922 a patch smaller than
                        the ground's columns are apart where it lies (a ball
                        field's sand 135 m out and more) is not drawn, but
                        for mapped rock (`landform.ts`
                        §`leaveOutSmallPatches`); since #4925 a long
                        thin one, as a strip of beach, is held to its length. Since #2754 a beach or a pier
                        outranks a park or a town drawn round it
                        (`BARE_KINDS_OVER_LAND`), and a footprint on it in
                        a mapped park (not a protected area's boundary,
                        #2657) is still dropped (`insidePark`). ⚠️ **Since
                        #2696 (proposed) a yard is not a park here**: a
                        footprint touching a `garden`, `grass`,
                        `village_green` or `allotments` (`land-class.ts`
                        §`YARD_KINDS`) is kept; rule 2 drops it only where a
                        park that is not a yard is within half a mask cell
                        (§`parkProperNear`).
                        Since #2976 `grassland` and `heath` are `farmland`, as
                        `meadow` is: open pasture where the procedural world
                        drew before, and a building mapped there is kept;
                        inside a protected area (#2657) each reads as the
                        area, below it (`OPEN_GROUND_KINDS`).
                        ⚠️ `unknown` and `other` are the procedural world,
                        item for item, and each change has a lever
                        (`SceneInput.countrysideOff`, the realistic page's
                        `-land-planting`, `-land-boundaries`,
                        `-ground-clutter`, `-hedge-breaks`,
                        `-small-stones`, shown on `town=countryside`)
                        ⚠️ Since #2684 (ADR 0070) `built-up` includes
                        INFERRED land: unmapped ground within 60 m of a
                        residential street where the streets are a
                        suburb's (`inferBuiltUp`), so a suburb mapped by
                        its streets alone gets lots and no field fences.
    src/game/park-dressing.ts
                        what a golf course and a cemetery are drawn WITH
                        (#2685, the owner's hold of PR #2689 on 2026-11-16:
                        each must read from the bike). On the ground, in the
                        photographic ground's own call: a window of the mask's
                        park looks round the rider (`ParkGround`, an 800 m
                        RGBA texture, `three-renderer.ts` §`ParkGroundPaint`)
                        that §`PARK_GROUND_MIX` paints a course's striped
                        fairway lanes and rough, greens, fringes and bunkers
                        (seeded, and mapped `sand` inside a course) and a
                        cemetery's kept grass and narrow gravel paths from,
                        the paths only past `CEMETERY_PATH_ROAD_CLEARANCE_METRES`
                        (the window's alpha) — no triangle, no call. A flag
                        stands at every green the window paints, scaled past
                        `FLAG_TRUE_SIZE_METRES` (§`flagScaleAt`), the owner's
                        ruling of 2026-11-16 that golf read from a public road.
                        Standing on it: headstones in rows (the paths' grid is
                        the shader's twin, §`isPathRow`), a low wall along a
                        cemetery's outline open at the road, and a flag at
                        each green, every one a box in ONE instanced call
                        (§`ParkDressingBelt`, built on the first realistic
                        frame, with a piece or none: #4779), ≤ `PARK_DRESSING_CAPACITY`
                        (512) nearest first, inside `realistic-budget.ts`
                        §`REALISTIC_PARK_DRESSING_TRIANGLES`. A green is kept
                        off the road and off every stand of trees
                        (`scatter.ts` §`golfStandAt`). `SceneFrame.parkDressing`;
                        lever `-park-dressing`, page `town=parks`.
                        ⚠️ **Since #2688 a pitch and a playground too**
                        (`park-fields.ts`): a pitch's lines (flat boxes, not a
                        decal, cut where the ground folds, §`laidAlongTheGround`) and its goals, net, hoops or backstop by its
                        mapped `sport` (`LandUseFeature.sport`), and a
                        playground's swing frame, slide and climbing frame,
                        after the 512 in the same call, ≤ `PARK_FIELD_CAPACITY`
                        (80) nearest first, in their own term
                        §`REALISTIC_PARK_FIELD_TRIANGLES`; page `town=fields`
    src/game/parked-cars.ts
                        the parked cars of an ordinary ride (#3278): SCENERY,
                        never an obstacle and never read by a simulation or
                        the trainer. Placed from what is already planned — a
                        mapped house's garage driveway (`FootprintPlan.driveway`),
                        a shop's apron deep enough for a car and a doorway,
                        and the kerb of a mapped `minor` or `major` side
                        street with a building on it (`nearby-streets.ts`'
                        pieces) — hashed from the ride's seed and the place,
                        so a replay draws the same street. A car's whole box
                        keeps `PARKED_CAR_ROAD_CLEAR_METRES` (4.5 m: the
                        carriageway and a metre) off the middle of ANY
                        stretch of the ridden road, behind a city centre's
                        pavement, and clear of every footprint, every other
                        street's surface, every mapped footway, water and
                        every other car. ⚠️ **None at the kerb of the ridden
                        road** (the village's and the city's street of
                        `streets.ts`): three lanes and the racing line leave
                        0.4 m inside each kerb, so a procedural village has no
                        car and its frozen frame is untouched. ⚠️ **None at
                        any kerb on an open-world ride** (`ParkedCarSite.kerbs`):
                        every street there may be ridden next, and a car also
                        keeps 4.5 m off the middle of each. ⚠️ **None on a
                        `service` road**: the tiles cannot tell a driveway or
                        a parking aisle from an alley (ADR 0091 D-3).
                        Streets are read off the map's own lines
                        (`WorldCorridor.streets`), never a frame's side
                        roads, so a car does not come and go with them.
                        `scene.ts` asks about the road 40 m ahead of the
                        rider, and again only when that enters another 16 m
                        cell; ≤ `PARKED_CARS_MAX` (36) nearest first, out to
                        150 m. ⚠️ **Wheels go by the RIDER's place, not the
                        cell's** (`parkedCarsSeenFrom`, asked every frame, a
                        distance a car): the ≤ `PARKED_CARS_NEAR_MAX` (12)
                        nearest the rider within 60 m, the rest the body
                        alone — by the cell, 40 m up the road, the car beside
                        the rider stood on empty arches on a dense street. It
                        hands back the same list until a level changes.
                        ⚠️ **A car the drawn ground no longer reaches keeps
                        how it stood (#4720)**: a plan stands a car on the
                        ground its frame draws, which begins 60 m behind the
                        rider, and a car past that end was stood at the
                        ground's EDGE, which moves with the rider: 0.64 m a
                        plan on a 4 % climb. `parkedCarsStoodAsBefore` gives
                        it the plan before's height and pitch
                        (`parked-cars-standing.test.ts`).
                        Drawn by `three-renderer.ts`
                        §`ParkedCarBelt`: ONE merged mesh and one call of its
                        own, each car its OWN body's triangles (never the
                        Delivery roster, where every instance submits every
                        kind), rebuilt only when the list changes, inside
                        `realistic-budget.ts` §`REALISTIC_PARKED_CAR_TRIANGLES`
                        (13 440, in the worst frame's sum) and
                        §`REALISTIC_PARKED_CAR_DRAW_CALLS` (1). Realistic
                        world only; the bodies and atlas are #2847's committed
                        `cars.glb` and `cars_atlas_256.ktx2`, no new file.
                        `SceneFrame.parkedCars`, said by `SceneInput.parkedCars`
                        (`GameView`: every ride but a Delivery round); lever
                        `-parked-cars`, pages `town=houses`, `town=commercial`
                        and `town=streets`.
    src/game/field-life.ts
                        life in the mapped fields (#3286): SCENERY, never read
                        by a simulation or the trainer. Small seeded herds of
                        cows and sheep on a mapped `meadow`, `grassland` or
                        (#4366) `farmland`, and on open rural ground where no
                        land use is mapped (mask `other`, ≥ 100 m from
                        built-up land, ≤ 12 footprints within 200 m; share
                        0.12, against 0.4 on a mapped field),
                        placed grazing or head up by hash (moved by the view
                        since #4388, the next entry),
                        and round bales on mapped `farmland`. Hashed
                        from the seed and a fixed cell of the ground, so a
                        place is the same on every ask. A piece stands inside
                        its own polygon by `FIELD_LIFE_EDGE_METRES` (4), where
                        the mask says `farmland`, ≥ 25 m from ANY stretch of
                        the ridden road and 10 m from every mapped street and
                        path, and 10 m from every footprint's box: never on
                        a road, a verge or a yard. ⚠️ **Read corridors only**:
                        the procedural world, the owner's village and wooded
                        holds have none. ⚠️ **The bales are the VIEW's
                        to show** (`balesInSeason`, from the season it was told
                        by `GameView.setSeason`): late summer and autumn, from
                        1 September (the clock's first autumn) until its winter
                        starts; none in the tropics or with no hemisphere.
                        `scene.ts` asks about the road 40 m ahead, again per
                        16 m cell, and stands each on the frame's ground.
                        Shapes since #4387: a cow, a sheep and a bale the
                        pipeline models from its script's numbers (Quaternius's
                        pack from #3384), one GLB (`realistic-assets.ts` §`REALISTIC_FIELD_LIFE`,
                        nodes in `field-life-shapes.ts`, made by
                        `tools/realistic/blender/process_field_life.py`);
                        no shapes loaded, no belt. Shed at rung 3 with the
                        parked cars (`quality.ts` §`SCENERY_STOPS_AT`). Drawn by
                        `three-renderer.ts` §`FieldLifeBelt`: ONE merged mesh,
                        one call, inside `realistic-budget.ts`
                        §`REALISTIC_FIELD_LIFE_TRIANGLES` (11 880, the caps at
                        `REALISTIC_TRIANGLES`' `animal` 1 200, `animal-far` 150
                        and `bale` 60) and §`REALISTIC_FIELD_LIFE_DRAW_CALLS`
                        (1). A mapped field's roadside gate stands where the
                        field starts past another mapped class (`settlements.ts`
                        §`atFieldMouth`), in the fence's own draw. Lever
                        `-field-life`.
    src/game/field-life-motion.ts
                        how the field animals MOVE (#4388, the owner's ruling
                        of 2026-12-14): a grazing head down and up and now and
                        then right up, a look round, ear flicks, a tail swing
                        and swish, and rarely a slow step or a turn round.
                        ⚠️ **Stateless**: `fieldAnimalMotion` is a function of
                        the ride's clock (`frame.water.seconds`, so a held ride
                        holds them) and the animal's own hash
                        (`FieldLife.beat`, one a member, where `look` is the
                        herd's), every period and phase from a stream of its
                        own, so no two of a herd are in step. ⚠️ **An animal
                        never leaves its place's rules**: it steps only its
                        `FieldLife.stride` forward along its heading and back
                        (a cow 1 m, a sheep 0.6 m), which `field-life.ts`
                        §`strideOf` grants whole or not at all, by asking the
                        placement's own rules of four points along it with
                        half a gap to spare, against the other members and
                        the strides already granted; none granted, it only
                        turns about its middle. No place moved for it.
                        ⚠️ **A stride costs about what a place does, and
                        that is held** (PR #4406): each rule is asked once
                        of the animal's own place with the stride added to
                        its clearance, and of the four points only where
                        that fails; and only a herd that puts an animal
                        among those a frame draws is asked at all (`Herd`).
                        `field-life-motion.test.ts` counts the asks.
                        `scene.ts` §`withStrideRise` stands the stride's end
                        on the frame's ground, and since #4413 draws no
                        animal whose stride ends where the frame draws none
                        (it was kept with its stride dropped, which a re-plan
                        could grant back: a jump of a whole stride). **Drawn
                        by bones, still ONE
                        merged mesh and one call**: `FieldLifeBelt` is a
                        skinned mesh of 91 bones where the shapes carry a rig;
                        a corner is baked where the still animal has it and
                        names one bone, and a frame writes each bone's move
                        (`writeFieldAnimalBones`) and rebuilds nothing. A near
                        animal is its head-up shape, its head put down by its
                        neck's bone (held equal to the modelled grazing shape
                        by `field-life-belt.test.ts`); a far one keeps its
                        still shape and one bone, so it only steps and turns.
                        The rig is the file's: each corner's part is the
                        FOURTH channel of its colour (part ÷ 15) and the near,
                        head-up nodes carry `extras.rig`
                        (`process_field_life.py` step 6); no corner, normal or
                        colour moved. Held still under
                        `prefers-reduced-motion`; shed with the field life at
                        rung 3, having no existence outside its belt. ⚠️ The
                        realistic page holds the clock at nought with `at=`,
                        so a held screenshot shows them as placed; name
                        `clock=` beside it for the same frame at another
                        moment.
    src/game/ground-cover.ts
                        the ground cover beside the road (#4642): GRASS WITH
                        HEIGHT (fresh, seeding, dry), low weeds and clover,
                        wild flowers, fallen leaves, small stones and grit,
                        and a FRINGE of short grass standing at the road's
                        and the mapped paths' edges and leaning over the
                        line (`fringeAt`, `fringeLines`), SCENERY,
                        the realistic world only and its TOP RUNG only
                        (`SCENERY_STOPS_AT.groundCover`, which settles #631:
                        cover near the camera is the first thing the ladder
                        sheds). Pure: seeded candidates a 4 m length of road
                        (`coverCandidates`), the lengths counted in RIDE
                        distance (`coverChunkAt`) so an open-world view change
                        moves none (#3055; held by `scenery-anchor.test.ts`),
                        chosen by land class (`COVER_MIX`:
                        fewer in a built-up street, stones only on bare
                        ground, none in water), each with its own reach of 8
                        to 30 m. NOT evenly. The grass is a SWARD
                        (`swardCandidate`): cards three metres wide standing
                        across the road from 0.7 m to 16 m off its edge,
                        half a metre tall at the most, lower and narrower by
                        the road, thick and tall in one place and thin in the
                        next (`coverPatch`), sparser and shorter outwards;
                        none on a lawn (`COVER_LAWNS`), which is the ground's
                        own mown photograph, and less in a wood. ⚠️ No card
                        stands across a FOLD of the drawn ground
                        (`COVER_GROUND_FOLDS`, `besideFold`): three metres of
                        straight foot over one hung 0.3 m in the air. Wild
                        flowers stand in a few patches of it (`coverBloom`),
                        one kind to 28 m of a side: a card of HEADS alone,
                        in the flower's own colour, just before the grass
                        that is their stems (#4865). Rough grass stands ALONG the face of every
                        hedge and wall the rider comes towards
                        (`footCandidate`), on a lawn too. The verge's first
                        0.9 m has only grit, and weeds and tufts gather at
                        the foot of fences and posts (`CoverGround.boundary`,
                        from `scene.ts` §`nearestBoundaryFoot`, the nearest by
                        its face), never inside one. A length is planned ONCE, as it comes into
                        reach (`scene.ts` §`groundCover`), and kept off every
                        pass of the road, the mapped footways, the streets'
                        paving, water and everything built by the functions
                        the trees are kept off them by; **none on a
                        procedural village's ground**, which is why the
                        frozen village frame gains no call. A frame's list
                        changes only where the rider enters another length,
                        and a piece joins or leaves it with nothing of it
                        drawn (`coverListed`, held by `ground-cover.test.ts`),
                        so nothing pops; the fade is by distance ALONG the road
                        from the rider (`COVER_SHARE_GLSL`, its TypeScript twin
                        `coverShare` run against it through `glsl-testing.ts`).
                        ⚠️ **Since #5002 a card is its full size from the
                        first** and comes in blade by blade
                        (`coverDissolve`): it used to grow out of the ground as
                        the rider came up to it. The first
                        2 m behind the rider count as beside them, being the
                        bottom corners of the picture. Drawn by
                        `three-renderer.ts` §`GroundCoverBelt`: ONE instanced
                        call of two-triangle cut-out cards, 460 at most (920
                        triangles, what the 300 000 ceiling had left). ⚠️ It
                        is drawn BEFORE the ground
                        (`GROUND_COVER_RENDER_ORDER`): the grass covers a
                        tenth of an open road's picture, and drawn after it
                        those pixels ran the ground's program for nothing,
                        6 % of the frame. The cards wear
                        `ground_cover_atlas.ktx2`: thirteen tiles, the three
                        swards two cells wide (`coverCellOf`), of
                        PHOTOGRAPHED plants on 1024 × 512 px, rendered by
                        `tools/realistic/blender/process_ground_cover.py`
                        from CC0 scans (`ASSETS.toml` has its row and its
                        sources; `REALISTIC_GROUND_COVER_BYTES` is its own
                        ceiling), loaded with the world, built on the first
                        realistic frame whatever the rung so its program is
                        compiled before the ride (held by the browser gate:
                        `game-harness.ts` §`BELT_ARRIVALS` counts no program
                        linked in the frame the first cover comes into
                        view). A card stands on the frame's own ground
                        (`standCover`, about 0.03 ms a frame), leaning as its
                        blades do and its top tilted back from the eye
                        (`coverTilt`) so it is not seen edge-on from above;
                        its foot is shaded and thinned into the ground
                        (`coverRootShade`, `coverFootAlpha`), and a sward's two
                        ends thinned and lowered by the picture's own light
                        (`coverEndAlpha`, #4876), so a patch of tall grass has
                        no upright edge. ⚠️ A PATH's fringe is drawn as near
                        the eye in depth as the path's `polygonOffset` pulls
                        the path (`coverPull`): without it the path was drawn
                        over the tuft's foot and the tuft stood on it. The
                        season picks the tiles (`coverShown`: flowers from
                        spring until autumn, by the calendar (`season.ts`
                        §`Nature.flowersOver`, #4965), leaves in it; on snow only what stands
                        through it, narrow bent stalks for 15 % of the grass,
                        white at their foot in the atlas: `snowBuried`) and grass takes the ground's own
                        colour, turning to straw as the season dries it
                        (`COVER_STRAW`); in autumn the ground turns with it
                        (`world.ts` §`grassInSeason`, #4865), or each straw
                        tuft is a clump on July's green, and it goes dull
                        under bare trees (#4886). §`groundNowIn` is the one
                        place that is worked out, for the ground, the far
                        hills and the light the riders take off it (#4837).
                        With the cover the road's EDGE is worn, in
                        the ground's own program (`realistic-look.ts`
                        §`edgeWobble`, §`edgeSoil`): the grass's line moved
                        in and out and soil in the bays it leaves, behind
                        the uniform `oylEdgeWear`, which a frame without
                        cover leaves at nought.
                        `SceneFrame.groundCover`, said by
                        `SceneInput.groundCover` (`GameView`
                        §`drawsGroundCover`); lever `-ground-cover`; the
                        page publishes `groundCover: { pieces, triangles }`.
                        ⚠️ A path's edge has the fringe and no soil of its
                        own; kerbs are `streets.ts`'s (#1535, #1565).
    src/game/far-hills.ts
                        the hills on the horizon drawn as land (#4643), the
                        realistic world only and every rung but its last
                        (`surfaceDetail`). The SAME ring, the same call and
                        the same triangles (`HorizonRing`): what is new is its
                        material (`three-renderer.ts` §`FarHills`), which
                        reads a picture of ridge behind ridge, fields and
                        woods, 2 048 × 128, PAINTED once with the first
                        realistic frame (no file, no licence row; the stylised
                        world never paints it). How much of it is wood, fields
                        or water in each direction is the MAP's (`hillsLand`,
                        off the ride's land-class mask, read every 200 m and
                        blended between, so it never steps); a ride with no
                        map is a third wood. Its colours are the ground's own
                        under the frame's light, season and snow
                        (`hillColours`), and its woods have the leaves the
                        trees beside the road have (`bare-trees.ts`
                        §`leavesIn`, #4837). Its haze is the ground's own air
                        (`far-air.ts`, `hillsHaze`): at the foot what the last
                        of the ground has, more with each ridge, and laid on
                        after the tone mapping as fog is, so no pale strip
                        lies between the two in any weather. The picture runs
                        2° under the eye's level, for a brow the ground ends
                        at. ⚠️ **Solid at and
                        under the ring's crest** (#544): only trees over it
                        are cut out. Both programs stand in the scene from the
                        first realistic frame (`HorizonRing.readyLand`), so a
                        rung's step builds none.
    src/game/far-air.ts
                        how the fog thickens past 150 m in the realistic world
                        (#4643): ever more slowly, so what is a kilometre off
                        is hazed and still there, and by the frame's own fog
                        density, so rain and dusk leave less of it. ONE law
                        for the ground, the mapped buildings whole and as
                        shapes, and the hills' foot (`three-renderer.ts`
                        §`withFarAir`): ⚠️ a material past 150 m with a law of
                        its own stands clearer or paler than what it stands
                        beside. Trees, road and roadside keep the plain fog.
    src/game/skyline.ts
                        the town in the distance (#4643): the ride's OWN
                        mapped buildings past where the belt draws them whole,
                        as plain hazed walls and roofs at their true place,
                        size and height, windows melting into the wall as they
                        shrink. Nothing is invented: no mapped town, no
                        skyline. To 1 300 m, and a tower to 1 800
                        (`skylineTallness`); where a city fills the room for
                        triangles that is drawn in, and since #4881 the taller
                        a tower the further off it keeps its place, by the
                        root of its height. **A free ride's is drawn from
                        `far-town.ts` alone** (#4829, below), to the same
                        reach: a building planned mid-ride comes out of the
                        haze over 60 m of road (`skylineArrived`) and only
                        where there is room, so a town that arrives pushes
                        nothing out, and one a later view stands on other
                        ground eases to it (`skylineRise`). Drawn by
                        `three-renderer.ts` §`SkylineBelt` in ONE call of at
                        most 6 000 triangles, and those only out of what the
                        frame's buildings, fences and houses leave of the
                        structures' own term (`RealisticDrawing`
                        §`#updateSkyline`): it takes nothing from them and
                        moves no ceiling. **Nothing pops**: a shape's cover is
                        worked out from distance (`skylineCover`, and its GLSL
                        held to it), a building passes from its shape to the
                        belt's own between 290 and 380 m, one the belt takes
                        up or lets go nearer than that is eased over 40 m of
                        road (`SKYLINE_SWAP_METRES`), and a map taken up
                        mid-ride (#4408) comes out of the haze as the rider
                        rides. ⚠️ One step is left: a building the belt lets
                        go changes from its own form to its shape in that
                        frame. A city's plans are read 1 500 a frame
                        (`skylineReady`), and what was drawn stays until
                        the new set is read. Shed at rung 3
                        (`SCENERY_STOPS_AT.skyline`). The realistic page's
                        `town=skyline` is open country with a made-up city a
                        kilometre off. Since #4861 a building mapped in parts
                        comes and goes as one, at its foot's place and its
                        top's height.
    src/game/far-town.ts, src/game/open-world/far-plans.ts
                        a free ride's town past the 600 m its buildings are
                        planned whole to (#4829). The tile worker plans the
                        walls, roof and height alone of what stands out to the
                        skyline's reach, the nearest first, at most 32 a step,
                        and the page asks for the next step on the last one's
                        answer (`tile-planner.ts`, `far`), so a tile or the
                        rider's own street waits for one at the most and the
                        page only adds a few numbers. ⚠️ **Out of the 3 × 3
                        blocks already held and nothing else**: it asks for no
                        map data (`tile-plan-wiring.test.ts` "#4829" holds the
                        archive's reads to the byte), so the distance ends
                        where they do, 1 880 m off at 40° of latitude and
                        1 220 at 60, less what is ridden before the next are
                        read. Each building has one number for the ride
                        (`FootprintPlan.place`), by which its shape is found
                        when the belt draws it whole, and keeps its paint: each
                        plan of it, near or far, wears the last one's. A city is held to 24 000
                        triangles and let go past twice that. A new view of
                        the road moves what is planned to its ground, and
                        tries again what the last one dropped. None on the
                        page's fallback.
    src/game/moving-cars.ts
                        the moving cars of an ordinary ride (#3283): SCENERY,
                        never a hazard, no sound and no game event. Oncoming
                        in the other half (middle 2.05 m out) and crossing a
                        mapped crossroads whose street runs straight over the
                        route. ⚠️ **A function of the rider's drawn distance,
                        never a clock** (the cyclists' rule): a replay at any
                        frame rate draws the same traffic, and a crossing car
                        has left the carriageway by `MOVING_CAR_CLEAR_METRES`
                        when the rider is `JUNCTION_CLEAR_METRES` (40 m) short
                        at ANY speed; the cost is that a car's speed is a share
                        of the rider's. Rates by the ridden road's setting
                        (`trafficSettingAt`, off the mapped way it runs along):
                        none on a path or cycleway, 1 a km on a lane (#4368,
                        twice #3283's 0.5), 2.5 in a town, 5 on a major road.
                        ⚠️ **One rule for the
                        oncoming half**: a car is dropped where an oncoming
                        cyclist or an earlier cell's car would come within the
                        gap along the road, or where the rider's own line comes
                        within it at an apex; the cyclists are never moved.
                        Only on a route ride with map data, at a rung that
                        draws people, and never in a lap race, a room, beside
                        a ghost, or on an open-world ride (#2916); a Delivery
                        round has its own pick of them
                        (`delivery/traffic.ts`, #4554). #4363: beside the pacer and in a group
                        ride too — a crossing car is placed by the LEAD rider,
                        and an oncoming car is hidden before it meets anybody
                        in its way (`scene.ts` §`outOfTheWay`, latched while in
                        reach). #4374: in a group ride, one that the next
                        pull-off would meet is never brought into view: the
                        rules are asked once a car, as it comes into reach
                        (`SceneInput.pullOffWithin`, `ride-group.ts`
                        §`groupPullOffWithin`). What a ride remembers between frames — the
                        cars hidden, what placed each crossing under way
                        (§`crossingCarsHeld`) — is the caller's
                        `SceneInput.movingCarMemory`, one a ride in `GameView`,
                        never module state. Drawn by §`ParkedCarBelt` in
                        its one call, ≤ `MOVING_CARS_MAX` (3), each with its
                        wheels and in a parked car's place, so the belt's worst
                        frame is #3278's; pose by `deliveryCarPose`, baked on
                        the CPU, only the moving cars' range re-uploaded a
                        frame (`realistic-budget.ts`
                        §`REALISTIC_MOVING_CAR_TRIANGLES`). `SceneFrame.movingCars`,
                        said by `SceneInput.movingCars` (`GameView`: a free ride,
                        a workout, the pacer, a group ride — `groupRide` — and
                        a Delivery round).
    src/game/held-parts.ts
                        no piece of a mapped building hangs in the air (#4861).
                        The placement rules judge each `building_part` on its
                        own, so on a slope a tower's wide shaft was dropped
                        (`too-steep`) and the small crown mapped on top of it
                        kept. A part on a `min_height` is drawn as mapped where
                        it stands on drawn parts that are at least as much of
                        what the map puts under it as was dropped, or, with
                        nothing mapped under most of it, where it is fixed to
                        the side of one that is drawn as mapped (a real
                        overhang), within 50 m of the building on the ground
                        (#4871), the nearest it is joined to (#4882). Otherwise it is
                        brought down onto what is drawn under it, or to the
                        ground, if it is at least as tall as the gap; or it is
                        left out, `in-the-air`. Pure, at plan time, its work
                        and each step of it bounded (a step of any planner is
                        time that a write to the trainer can wait: test it by
                        a count, on a map made to be bad). `FootprintPlan.on`
                        names what a part stands on: the belt never draws the
                        one without the other, and ranks a building by its foot
                        (`mapped-buildings.ts` §`mappedBuildingsOf`). A free
                        ride keeps an outline that is itself the lower part
                        (`world-data/part-outlines.ts`).
    src/game/footprint-buildings.ts
                        each mapped footprint planned as a building (#1540):
                        P-9's placement rules, in order and counted as
                        `FootprintVerdicts` (since #4870 the ground may fall
                        under a tower by a tenth of its mapped height, not a
                        house's 2.5 m: it has no plinth and no shared wall,
                        its own walls run down into the ground with windows
                        below the ground floor on all but the door's);
                        storeys, a roof and surfaces
                        by `land-class.ts` §`kindAt`; since #1581 a seeded gable
                        or hip at a seeded pitch, overhanging, a chimney, a
                        door canopy and four seeded paints no neighbour within
                        30 m shares (`paintTown`); since #1588 a US house —
                        clapboard, shingles, sash windows, a foundation band,
                        a garage and its driveway, gutters, a downpipe and
                        dormers — each vertex's style in `STYLE_FLOATS`;
                        since #1590 a commercial one a main-street shop — a
                        shop front, a plain sign band (no text), an awning on
                        some, a cornice and taller windows;
                        since #1589 a front porch on about half its houses
                        (`porch.ts`, shared with a lot's farmhouse), kept
                        off the road's clearance, shortened or dropped, its
                        triangles written when first read, not at the press;
                        since #1635 a terrace in a `town` or `city-centre`:
                        party walls (`partyWallsOf`, an edge grid, never all
                        pairs) drawn only above a lower neighbour, plain, and
                        a flat roof under a cornice (`town=terrace`);
                        since #1660 an L, T, U or Z pitched over its 2–3
                        rectangles (`rectilinear-roofs.ts`), flat where a
                        split would pass the caps (`-split-roofs`);
                        since #1782 a house's US archetype — ranch, Cape,
                        Colonial, Foursquare, bungalow or gable-front
                        farmhouse (`house-archetypes.ts`) — setting its roof,
                        pitch, porch, shutters, picture window, dormers,
                        garage and cladding together, `unknown` planned as
                        before (`-house-archetypes`, `town=houses`);
                        since #1793 a mapped start year narrowing the ranked
                        candidates to its era (`ARCHETYPE_ERAS`,
                        `archetypeCandidates`), one of the era before a
                        timeless Colonial or farmhouse, never widening and
                        ignored where it leaves none (`-start-year`,
                        `town=dated`);
                        since #1785 a gambrel, half-hipped, saltbox or
                        side-hipped roof (`variantRoof`) on a share of the
                        farmhouses, bungalows, Colonials and ranches, on a
                        rectangle or each split one, the eaves at the mapped
                        height, plain over a cap (`-roof-variants`);
                        since #1786 each archetype's dormers — two gabled on
                        a Cape, a hipped one on a Foursquare's route-facing
                        slope, a wide shed one on a bungalow — each kind on
                        its own least pitch (`dormerOf`, `-dormer-variants`);
                        since #1784 a full-width front porch on posts on a
                        Foursquare, a bungalow and a farmhouse, and each
                        archetype's eaves — 0.65 m on a bungalow and a
                        Foursquare, 0.15 m on a Cape, 0.4 m on the rest
                        (`-archetype-porches`). ⚠️ **Known gap**: the
                        eave's shadow on the wall (`facade.ts`
                        §`OVERHANG_SHADOW`, `eavesShadeAt`) is still cast
                        from the constant `EAVES_OVERHANG_METRES`, so a
                        0.65 m eave casts a 0.4 m eave's shadow and a
                        0.15 m one too deep a shadow: #1784's answer (b),
                        no float carries the depth to the shader;
                        since #1783 a commercial or multi-family footprint's
                        archetype (`building-archetypes.ts`) — a brick
                        main-street block (sash windows over its shop front,
                        an awning on two in three), a strip front (its sign
                        band kept, one storey) or a garden apartment (a low
                        hip or gable over 300–1 200 m², clapboard or brick,
                        one door, no garage) — `unknown`, industry and towers
                        planned as before (`-commercial-archetypes`,
                        `town=commercial`);
                        since #1790 a mapped `roof:shape` drawn as tagged
                        (`MAPPED_ROOFS`: flat, gable, hip, a variant or a
                        skillion), on a rectangle or an L, T, U or Z and never
                        on a terraced footprint; `roof:orientation` and
                        `roof:direction` turning a rectangle's gable ridge
                        (`roofTurnedOf`); `building:levels` the storey count,
                        the eaves at the mapped height (`storeyMetresOf`);
                        `roof:levels` ≥ 1 admitting dormers below their pitch;
                        untagged footprints planned as before
                        (`-mapped-roof-shape`, `town=roofs`);
                        since #1791 a mapped `building_type` or `landmark`
                        (`building-types.ts`) over the land-use guess: a
                        house or bungalow by #1782's rule (a bungalow the
                        bungalow alone), a terrace by #1635's in any class,
                        apartments a garden apartment, a garage or shed one
                        windowless storey (a garage door, a plain door), a
                        barn planks under a gambrel, a shop or warehouse as
                        commercial or industrial, and a church, school or
                        any landmark a plain civic block whose plain painted
                        door takes no wreath; where a typed footprint also
                        carries #1790's tags, its `roof:shape` and
                        `building:levels` win over the type's default roof
                        and storey (the type keeps its walls, pitch, doors);
                        untyped planned as before
                        (`-building-type`, `town=typed`);
                        since #2021 a mapped place of worship (`worship`
                        landmark, church, chapel, cathedral) a steeple: a
                        square tower and pyramidal spire at the long axis's
                        end away from the front door, stepped onto the
                        footprint, 12 triangles
                        in `wall` and `roof`, left off before holes over a
                        cap (`STEEPLE`, `-steeples`, `town=typed`); since
                        #2100 24 (12 far) with a belfry's band 0.8 m deep
                        painted in `trim`, 6 m over the roof, the spire
                        shaded as a 60° slope and the church roofed in
                        `slate`;
                        since #1794 one whose footprint holds a nave
                        (≥ 80 m², rectangularity ≥ 0.6, a rectangle or
                        #1660's rectangles, its tower standing on it) a
                        church (`mapped-landmarks.ts`): the nave under a 45°
                        gable at any size, with that tower and spire, the
                        spire's top at a mapped height ≥ 1.6 times the
                        nave's walls (then 2 storeys) or else at 1.8 times
                        the ridge, at most 40 m, never under 3 m over the
                        tower; every other one as before
                        (`-landmark-churches`, `town=churches`);
                        since #1795 a mapped town hall or school
                        (`civicLandmarkOf`) of ≥ 100 m² and rectangularity
                        ≥ 0.6 as itself: brick, its front an odd number of
                        bays (`Windows.oddFront`) so the door is the middle
                        one; a town hall's entry under a posted canopy and a
                        cupola (`CUPOLA`, #2021's tower and spire small: 24
                        triangles, 12 far) on its ridge or roof; a school
                        none (`-landmark-civic`, `town=civic`);
                        since #2023 an untagged footprint inferred a shed
                        (12–20 m²) or a garage (20–75 m², aspect ≤ 1.75,
                        rectangularity ≥ 0.9, a house-sized footprint within
                        40 m, one the planner keeps, standing nearer the
                        nearest non-service street)
                        by `footprintKindOf`, spike 0033's thresholds, and
                        drawn as #1791's; a mapped type is never inferred
                        over, and a mapped roof or storey count beats the
                        inferred one's; the plan says so (`family`,
                        `inferred`); only while the type is read
                        (`-inferred-outbuildings`, `town=untagged`);
                        since #2024 on a `rural` stretch one of ≥ 100 m²,
                        rectangularity ≥ 0.9, ≥ 40 m back from the street,
                        behind a house-sized footprint within 80 m, a plank
                        barn (a gambrel on a seeded half, else a steep
                        gable), and over 250 m² a pole building (corrugated,
                        blind, a 20° gable in `slate` at any size)
                        (`-inferred-barns`, `town=untagged` past 2 150 m);
                        since #2026 on a `village` or `town` stretch one of
                        ≥ 1 000 m² within 50 m of a primary, secondary or
                        tertiary street commercial, drawn as a mapped shop;
                        no parking half (`-inferred-commercial`,
                        `town=untagged` at 400–700 m);
                        since #2975 one the map's POIs make a shop or a café
                        (untyped, a shop, a warehouse or flats; never a
                        house, an outbuilding or a civic block) commercial,
                        a café's awning always, and an untyped one a fuel
                        POI is matched to, ≤ 1 500 m², an open canopy
                        (`FUEL_CANOPY`: a white slab with a band of colour,
                        on a column at each pump island, `FUEL_ISLAND`,
                        over a concrete forecourt out to the road,
                        `FUEL_FORECOURT`, which is its plan's `driveway`;
                        slab and columns in `wall` and `roof`, so it has a
                        far level; its paints `paintTown` leaves)
                        (`-map-pois`, `town=pois`);
                        since #1792 a mapped `building:material` and, on a
                        pitched roof, `roof:material` on the belt's own
                        surfaces (`MAPPED_WALL_SURFACES`,
                        `MAPPED_ROOF_SURFACES`: brick, plaster render,
                        concrete, metal corrugated, wood clapboard, glass a
                        tower's curtain wall, asphalt shingles, slate,
                        roof tiles; stone and a concrete roof unread), over
                        the archetype's cladding, and a mapped colour the
                        nearest paint its surface already has
                        (`building-paint.ts` §`MAPPED_PALETTE`,
                        §`mappedPaintEntry`, linear RGB over the list's
                        ground), which `paintTown` never moves
                        (`-mapped-paint`, `town=painted`);
                        since #2848 a paved apron before a commercial
                        footprint's front, laid by `shop-aprons.ts` (below)
                        once every plan is made (`layAprons`), in the plan's
                        `apron` role and outline (`-shop-aprons`,
                        `town=commercial`);
                        ≤ 640 triangles
                        by role, built ONCE at ride start by `GameView`, and
                        drawn by #1549 (`mapped-buildings.ts`). Since #1550 the
                        ride also reads their footprints (`mappedTown`, once a
                        corridor): a procedural lot keeps clear of every kept one
    src/game/shop-aprons.ts
                        the paved apron before a mapped shop (#2848, the
                        owner's ruling of 2026-11-18): for a kept footprint
                        `building-archetypes.ts` reads as commercial, from
                        its front wall to the kerb's line (0.1 m outside the
                        carriageway, as a driveway; in a city centre the back
                        of #1637's pavement, `streets.ts` §`cityPavementOn`),
                        only where the kerb is nowhere over 12 m from the
                        wall and no mapped footway comes within 2 m of that
                        ground (`APRON`). Columns ≤ 3.6 m along the wall,
                        each laid whole or not at all — never on a mapped
                        street but the route's own (`ApronObstacles`, by
                        `cross-streets.ts`' tolerance and angle), water or
                        its bank, a park, a wood or bare ground, another
                        footprint, a porch or a driveway — and the longest
                        unbroken run is the apron. ⚠️ **Cut
                        on the lines the ground bends on** (`landform.ts`
                        §`TERRAIN_COLUMN_OFFSETS`), every vertex 5 cm over
                        the ground: cut evenly every 2 m instead it stood
                        up to 9 cm off its lift over the verge's foot.
                        Plan-time only: the
                        `apron` role wears the walls' group and the shader
                        paints it (`CLAD_PAVING`, the driveway's), so no
                        call, texture or byte; near level only; counted in
                        the plan's ≤ 640 triangles (an apron that would pass
                        that is not laid) and so in
                        `MAPPED_BUILDING_TRIANGLES`. Its outline
                        (`FootprintPlan.apron`) is cleared as a driveway's
                        is: no tree, hedge or lot on it. ⚠️ The planner's
                        `ringsMeet` counts two edges on one line as meeting
                        wherever they are, so a column's ground is asked
                        about 5 cm inside its own edges (`columnRing`).
                        ⚠️ A tile is untrusted: the footways' and streets'
                        grids take 2 000 000 cell entries a corridor, and
                        past that no apron is laid at all
                        (`ApronObstacles.overflowed`)
    src/game/mapped-landmarks.ts
                        the mapped landmarks drawn as themselves (#1794): a
                        church's fit (`churchFits`), its steep nave's
                        features (`CHURCH_FEATURES`) and its spire's height
                        rule (`spireIsMapped`, `spireApexOf`); since #1795 a
                        town hall's and a school's (`civicLandmarkOf`,
                        `civicLandmarkFits`, `CUPOLA`), read by
                        `footprint-buildings.ts`; pure, plan-time, no draw
                        call, byte or shader term
    src/game/mapped-buildings.ts
                        which plans are drawn (#1549): indexed ONCE at the
                        press (`SceneInput.mappedBuildings`), the nearest in
                        400 m first — since #2094 after the nearest 4
                        landmarks in reach (a place of worship, a school, a
                        town hall: `MAPPED_LANDMARKS_AHEAD`, inside the same
                        count, budget and calls; `footprint-census-testing.ts`
                        counts why each kind is not drawn) — ≤ 36 (ADR 0054
                        D-5.6's cap, the owner's ruling), ranked by distance
                        with the frame's procedural
                        structures inside the 23 040-triangle term (#1586) —
                        since #2655 not its walls, hedges and fences, which
                        take only what the buildings leave — the far
                        level past 150 m (walls, plinth and roof: the plinth
                        since #2761, or a far house on a slope stood on
                        nothing), in ≤ 6 surfaces; no tree,
                        shrub or rock on a plan's ground. ⚠️ **One mesh, a
                        group a surface** (`three-renderer.ts`
                        §`MappedBuildingBelt`), refilled only when the rider's
                        100 m chunk or the rung changes, realistic rungs only;
                        the tint is a VERTEX attribute, and there is no ground blob (#620).
                        ⚠️ **One belt a world since #3119**: an open-world
                        ride's every plan is another set, handed to the belt
                        it has (`MappedBuildingBelt.rebind`,
                        `mappedBeltFor`) and refilled in its buffers; a new
                        belt allocated and uploaded ~10 MB inside the frame
    src/game/house-models.ts
                        which mapped plans are drawn as a house MODEL (#1585):
                        GildedAge's RVA set and Orzechu's shop, CC-BY-4.0, the
                        owner's download (Sketchfab needs an account; the lock
                        pins each archive, `sources.ts` §`HOUSE_MODEL_SOURCES`).
                        A plan fits when its minimum-area rectangle's sides are
                        0.8 to 1.25 of a model's, rectangularity ≥ 0.85, storeys
                        ±1, the same use and the door on the same end or side
                        (`HOUSE_FIT`); #1581's mixed town fits none, a Richmond
                        street's narrow lots. Near level only; one more mesh in ONE
                        material (the atlas), counted INSIDE the belt's 6 calls,
                        its triangles pooled in the 23 040. ⚠️ Textures are
                        admitted on the model's grant (ADR 0049's 2026-10-23
                        amendment); the shop's interior photo and door sign are
                        painted over in `blender/process_house_models.py`.
                        Since #3251 each model has a `style`, and a footprint
                        takes only a model of the style its setting calls for
                        (`houseStyleOf`): `modern` beside a `village`, `town` or
                        `city-centre` stretch, `traditional` on farmland and
                        beside a `rural` or unclassed one, and a seeded 0.5 of
                        a village stretch's traditional (the owner's ruling on
                        #3273: a village is a mix). The style chooses among
                        RESIDENTIAL models only, so the brick shop still stands
                        on a town's main street (#3334). ⚠️ All thirteen are
                        `traditional` and NO modern model is committed, so a
                        modern footprint is drawn as its extrusion: a modern
                        model joins as a row with `style: 'modern'`, held to
                        `realistic-budget.ts` §`REALISTIC_BUILDING_MODEL_TRIANGLES`
                        (3 000, ADR 0099 D-4.2). A village's plots with no map
                        data keep the traditional set. The look pair is
                        `town=richmond` against `levers=-house-styles`.
                        The modern look itself is built from code, not a file:
                        a modern footprint's extrusion is a CONTEMPORARY house
                        (`house-archetypes.ts` §`contemporaryArchetypeOf`,
                        `contemporary-flat` or `contemporary-low`: plain
                        windows, a picture window, no shutters, porch, dormer
                        or chimney, render or boards) and a 3 to 4 storey
                        residential block in a town the modern flats
                        (`building-archetypes.ts` §`modernFlatsFit`), both
                        chosen BEFORE #1782's and #1783's tables, which are
                        untouched. ⚠️ Their walls stay on the `render` surface:
                        a surface of their own was a seventh in a frame and
                        left front-row buildings undrawn
                        (`mapped-buildings-ahead.test.ts`). Pairs: `town=houses`
                        and `town=mixed` against `levers=-house-styles`
    src/game/facade.ts  a mapped building's windows and front door, laid out in
                        a bay and a storey (#1581), and since #1588 its US sash
                        windows, shutters, reveal and cladding — drawn by the shader
                        (`three-renderer.ts` §`withFacade`) from each wall
                        vertex's `FACADE_FLOATS`, so no triangle, texture or
                        draw call; `facadePartAt` and `claddingPartAt` are the
                        TypeScript twins the tests hold the layout with.
                        `setMappedFacadeShown` is the browser gate's control.
                        Since #1659 every window kind's reveal moves with the
                        view and the sun (`revealOf`, the shader's
                        `oylRevealOf`, reading the face frame `oylFaceN`,
                        `oylFaceU`, `oylFaceUp`, `oylToSunV`, `oylToEyeV`);
                        the realistic page's `-window-reveals` builds it out.
                        Since #1662 every pane shows a procedural room
                        behind it (`interiorAt`, the shader's `oylInterior`,
                        whose signature #1636 and #1665 call) and gives back
                        the sky by Schlick's Fresnel at metalness 0, not 0.35;
                        `-window-rooms` builds it out.
                        Since #1658 a sunlit wall under eaves has the sun's own
                        shadow from the eaves' edge (`eavesShadeAt`, the
                        shader's `oylOverhangShadow`); `-overhang-shadows`
                        builds it out. Since #1679 a cornice's too, on the
                        walls flagged `STYLE_CORNICE` and the parapet face
                        whose `skip` is its edge (`corniceShadeAt`), and an
                        awning's on the shop front whose `skip` is its depth
                        (`awningShadeAt`). Since #1661 every mapped face is
                        weathered (`WEATHERING`, `weatheringAt`, the shader's
                        `oylWeather*`; the photograph laid per building by
                        `photographShiftOf`); `-weathering` builds it out.
                        Since #1663 the trims (`TRIM`, `trimPartAt`, the
                        shader's `trimsGlsl`): a lintel over each window's
                        head on brick (stone) and render (the trim's paint),
                        quoins up a brick wall's corners unless it is
                        `STYLE_TERRACED`, and a string course on each storey
                        line with windows above it (`windowStoreysOf`, never
                        `DEFAULT_STOREYS`); `-facade-trims` builds them out.
                        Since #1636 a `city-centre` front wall
                        has a shop front whatever its use, and a tower of
                        `GLAZED_MIN_STOREYS` a curtain wall (`STYLE_GLAZED`,
                        `curtainWallPartAt`); the realistic page's `town=city`
    src/game/building-paint.ts
                        what a realistic building is painted (#1581): each wall
                        and roof surface's multipliers, the trim's and the
                        door's paints. A mapped plan carries four entries
                        (vertex colour, `oylTrim`); a #1550 lot carries a wall
                        and a roof (`lotPaint`, unlike its five neighbours) in
                        the instance colour's first two channels, read by the
                        structure materials (`withLotPaint`); since #1588 a house
                        lot's channel also says it is clad (`LOT_CLAD_STEP`),
                        and the shader draws clapboard and shingles, keeping its
                        chimney's brick by each vertex's `oylPart`; since #1589
                        a lot's porch (`LOT_PORCH_STEP`), without which every
                        structure material folds the farmhouse's porch away
                        (`withLotPorch`). Since #1566 a village's houses and
                        shops are painted as a lot is, a model wears its wall
                        entry as a hue (`lotModelPaint`), and the joinery's
                        timber (`planks`) is stained by its `trim` entry, the
                        wall's and roof's summed. Since #1665 a lot's lit walls
                        and roofs carry #1661's weathering (`withLotPaint`
                        calls `oylWeatherTile`, `oylWeatherGrime`,
                        `oylWeatherMoss`) and its lit glass #1662's rooms
                        (`withLotGlass`, `oylInterior`), each pane's rectangle
                        in the glass's otherwise unread `uv`
                        (`buildings.ts` §`glassPaneCoordinates`);
                        `-lot-realism` builds both out
    src/game/facade-kit.ts
                        a mapped footprint wrapped in modular facade pieces
                        (#3334, the owner's direction of 2026-11-26): 39
                        pieces from Quaternius's CC0 Downtown City MegaKit
                        (ADR 0099 D-1), in ONE GLB and one 2048 px atlas
                        (`realistic-assets.ts` §`REALISTIC_DOWNTOWN_KIT`,
                        `tools/realistic/blender/process_downtown_kit.py`).
                        `kitKindOf`: beside a `town` or `city-centre` stretch
                        and never on farmland, a commercial footprint is a
                        `retail` strip (one storey), a `shop` (two or three)
                        or an `office` (four or more), and a terrace's house
                        of two to four storeys a `townhouse`; every other
                        footprint, and every one beside a `village`, `rural`
                        or unclassed stretch, keeps what it draws today.
                        `kitStyleOf` chooses each building's own look, seeded
                        from its footprint: its skin from its extrusion's
                        wall (the kit's brick; `render`, the brick pieces
                        walled in the kit's concrete; `stone`, its cream
                        trim; `metal`), its window, cornice, shop front,
                        door, an awning or a sign band, pilasters, and a
                        fire escape on some brick fronts. `kitPaletteOf`
                        colours it from the plan's OWN paints (#3352: a
                        mapped wall colour as its skin's nearest shade,
                        `KitWrap.wallShade`, and `paintTown` keeps
                        neighbouring wraps' shades apart): every vertex
                        carries a class (wall, trim, accent, fixed) and the
                        atlas is baked neutral where the building colours it.
                        `wrapFootprint` walks the footprint's OWN outline: 2 m
                        bays, each piece stretched to its bay and its storey,
                        a shop front and the door on the edge facing the
                        street, windows above and (#4824) on a commercial
                        building's other walls' ground floor, always as cards
                        and in no bay a neighbour stands against, plain party
                        walls, a plinth, a cornice as tall as the parapet, a
                        flat roof.
                        ⚠️ A wrap holds `REALISTIC_KIT_WRAP_TRIANGLES`, 3 000
                        (the house models' price a building; it was the
                        structure class's 640, and most bays were flat
                        cards): every bay starts as a two-triangle CARD, then
                        a door, cornice and window are chosen that put the
                        WHOLE street front in RELIEF, the kit's own geometry,
                        and the rest is spent a row at a time. ⚠️ A wrap is
                        some thirty times its extrusion (2 785 against 78 on
                        the terrace fixture), so `selectMappedBuildings`
                        draws only the nearest `MAPPED_KIT_NEAR_MAX` (6) as
                        wraps, a side of the street in turn (by which way
                        each door faces), nearest the point 14 m up the road
                        from the RIDER (`nearWraps`; never the road's
                        ranking), so wraps keep beside the rider through a
                        100 m chunk. Two refill rules (`three-renderer.ts`
                        §`MappedBuildingBelt.needsRefill`): with the kit
                        loaded the belt asks every `MAPPED_KIT_STRIDE_METRES`
                        (10 m), and runs the selection into scratch where the
                        six candidates, AS A SET, are other plans than the
                        last refill's, or where the last refill drew fewer
                        than six (#3356: there the guard's answer moves while
                        the candidates do not); and it is REWRITTEN only where
                        the wraps that selection would draw are other plans
                        (`wrapsWouldChange`). ⚠️ A refill every 18 to 29 m on
                        a street of wraps, 10 m at the most, where a chunk
                        is 100 m;
                        `MAPPED_KIT_TRIANGLES` (18 000),
                        out of the pooled 23 040 which is NOT raised, and one
                        wrap fewer wherever a wrap would cost the frame a
                        building or a procedural structure. What they take
                        is the field boundaries' (31 structures left become
                        5; `mapped-kit-belt.test.ts` holds each figure).
                        Drawn at the near level only, as a model is
                        (`FootprintPlan.kit`; its extrusion is its far level
                        and the same height); never where a house model fits
                        (the brick shop stays), on a part, under a pitched
                        roof, or round a courtyard (#3350: the wrap roofs
                        its outer ring alone, and the extrusion keeps the
                        courtyard open). A city centre's own lots (#1637) ARE wrapped,
                        as a mapped shop is. One more draw call for
                        every wrap in view, counted INSIDE
                        `MAPPED_BUILDING_DRAW_CALLS` as the models' is;
                        the belt writes the wraps after the models in the
                        models' own buffer and `kitMesh` draws that range in
                        the house models' program with the kit's atlas bound
                        (`three-renderer.ts` §`writeKitWrap`). Its bytes are
                        `realistic-budget.ts` §`REALISTIC_DOWNTOWN_KIT_SURFACES`.
                        The look pair is `town=terrace` against
                        `levers=-facade-kit` (houses to 1 200 m, shops and
                        offices beyond), or `town=city-street`, whose street
                        front is #1637's lots (NOT `town=city`: its front is
                        procedural house lots, which no wrap reaches).
                        ⚠️ No tablet has drawn it: the frame check and the
                        owner's look are owed
    src/game/streets.ts a village's kerbed pavements (#1535) — along each side's
                        BUILT plots (`settlements.ts` §`siteAt`, §`villagePlots`,
                        the houses' own decision), on the road's edge, never on
                        any stretch's carriageway or on water; none for a
                        farmstead. ⚠️ **A mesh, not structure items**: one
                        `WeakMap`-cached street a village, `SceneFrame.streets`,
                        drawn in both worlds in ONE call by `three-renderer.ts`
                        §`PavementBelt` (ambientCG's paving in the realistic
                        world), outside `structureItems` and outside
                        `REALISTIC_FRAME_TRIANGLES` by that constant's own rule
                        (`REALISTIC_STREET_TRIANGLES` is theirs). Since #1536
                        each unbroken run carries lamp posts, bollards, a
                        bench and a bin by rule (`furnish`), built from numbers
                        (`three-renderer.ts` §`FURNITURE_STYLE` says why not
                        Poly Haven's) and drawn one instanced call a kind by
                        §`FurnitureBelt`, only within `FURNITURE_DRAW_METRES`.
                        Since #1551 a covered stretch takes its sides from
                        `footways.ts` instead. Since #1564 each built plot
                        whose pavement is laid has one path to its building's
                        front door (read off `buildingPlan`), merged into the
                        pavements' one call, one geometry group a path.
                        Since #1624 a street also carries its holiday
                        decoration ANCHORS (`decorations.ts` §`villageAnchors`:
                        lamp posts, doorsteps, eaves, the crossroads green;
                        never the church plot, never within an item's radius
                        of the carriageway or, since #1690, of the village's
                        crossroads side road; since #1627 one village-square
                        tree a village on its green, in the winter lights),
                        drawn by `three-renderer.ts`
                        §`DecorationBelt` in ONE call for every village within
                        `FURNITURE_DRAW_METRES`, glow and all
                        (`withDecorationGlow`, no lamp, no uniform), inside
                        `REALISTIC_DECORATION_TRIANGLES`. Since #1637 a
                        `city-centre` stretch (`MappedTown.urban`) has a
                        city's street, which no village is: 3.5 m pavements
                        both sides in 96 m pieces, lamps every 16 m, a bench
                        every 48 m, bollards only at mapped side roads'
                        mouths — inside `FURNITURE_CAPACITY` and
                        `REALISTIC_STREET_TRIANGLES`, neither raised. Since
                        #1625 Halloween's pumpkins stand on a HOUSE door's step
                        (`buildings.ts` §`frontDoorOf`, a doorstep anchor's
                        `step`), as lathe shapes (`DecorationShape`). Since
                        #1626 the winter lights wind lamp posts, string eaves
                        and wreathe village doors in the belt; a MAPPED door's
                        wreath is the facade's `WREATH_GLSL` (`oylWreath`, 0
                        calls), its gate control the `facade-wreath` lever.
                        ⚠️ **Since #4357 no street reaching past the far end
                        of the drawn road onto another pass's ground**
                        (§`onTheDrawnRoad`, a whole street, so `PavementBelt`
                        still rebuilds only when the set changes): on stacked
                        hairpin legs a piece stood 27 m over it in view.
                        Once taken off, off until the far end has passed it:
                        read afresh each frame a piece was shown and taken
                        off 11 times in 20 m. ⚠️ Behind the NEAR end a piece
                        is kept (it holds the pavement beside the rider): under
                        the ground on a climb. Over it, descending stacked
                        hairpins, its tail is cut off in 12 m steps (#4560,
                        §`withoutTails`), and with it what stands there
                        (§`onCutTail`); its walks stay whole, so nobody moves
    src/game/roadside-safety.ts
                        the open road's own safety furniture (#3284), placed by
                        rule because no map carries it: a steel W-beam guard
                        rail where the landform falls more than 3 m within
                        24 m of the edge (`terrainHeightAt`), on the outside of
                        a bend under 60 m radius over a 1 m fall, and 20 m along
                        each approach to a stream bridge from its parapet's end
                        (`waterways.ts` §`bridgeSpans`; since #4451 none on the
                        approach to a mapped span, and none along one); a marker post every
                        50 m each side (25 m on a bend under 200 m) where no
                        rail runs. Neither across a side road's mouth or a
                        driveway (the frame's side roads, on their own side of
                        the centreline only), a field gate, a footway, on
                        mapped built-up land or along a kerbed pavement
                        (`SceneFrame.streets`). Sampled on the ODOMETER's 2 m
                        grid, never the sliding corridor rows, so a run's ends
                        stay put. ⚠️ **The rail's top is read off the road's own
                        edge vertices** (`RoadCorridor.vertices`), 0.75 m over
                        them at every row. ⚠️ **Realistic world only, and no
                        mesh of its own**: the rail is `SceneFrame.guardRails`,
                        instances of `BridgeBelt`'s overpass box (≤
                        `REALISTIC_GUARD_RAIL_BOXES`, its triangle row in the
                        worst-frame sum); the posts are
                        `SceneFrame.markerPosts`, `post` scenery items the
                        renderer hands its belts after the scatter
                        (`withMarkerPosts`), kept out of `SceneFrame.scatter`
                        whose arrangement is pinned. The stylised world's
                        scenery-free frame is held to exactly 11 calls, so it
                        draws neither
    src/game/footways.ts
                        footways from the corridor's map data (#1551) —
                        `pavementSides`, the side of the drawn road's NORMAL a
                        sidewalk is mapped on (3–12 m out, within 20°), which
                        `streets.ts` lays a village's pavement on where read
                        (`unknown`, and #1535's own rule, where not); and
                        `footwayNetworkSteps`, 2 m polylines off the carriageway
                        and inside the corridor, which #1541's people walk
                        (`people.ts`). No crossing is either. It still
                        draws nothing: since #2972 `footway-surfaces.ts` does
    src/game/footway-surfaces.ts
                        the mapped footways DRAWN (#2972, the owner's ruling
                        of 2026-11-15) — `footwayNetworkSteps`'s lines as ribbons
                        on the ground by kind (paved footway, cycleway, park
                        path, steps in treads), and a zebra wherever a mapped
                        `crossing` crosses the drawn road. ⚠️ A ribbon is kept
                        off the carriageway by its own half-width, off the
                        mapped side roads (`people.ts` §`besideSideRoads`), off
                        mapped water, and off a drawn village pavement
                        (#1620's rule, `people.ts` §`onPavement`). ⚠️ Since
                        #4333 laid on THIS FRAME's drawn ground
                        (`landform.ts` §`groundHeightsUnder`), not beside
                        the nearest stretch of the route, which may be a pass
                        the frame does not draw: a path between two legs rose
                        100 m into the sky. ⚠️ **An end at the road reaches its
                        edge** (#4876, `toTheRoad`), along the mapped `crossing`
                        that carries it over (`crossingApproaches`): the map
                        ends the footway metres back in the grass. An end the
                        map holds no more of wears away over
                        `FOOTWAY_WEAR_METRES` (`looseEnds`). Chunked, planned the first time a
                        chunk is in reach, ≤
                        `FOOTWAY_FRAME_TRIANGLES` within `FOOTWAY_DRAW_METRES`
                        of the camera, nearest first; `SceneFrame.footways`,
                        drawn in ONE call by `three-renderer.ts`
                        §`FootwayBelt`, realistic world only, on the ground as
                        the side roads are. Lever `-footways`, page
                        `town=footways`. Since #4631 `footwayGround`: the
                        corridor's ribbons as ground, indexed once, which
                        `walked-ground.ts` asks
    src/game/walked-ground.ts
                        nothing grows on what a person walks, rides or drives
                        on (#4631, the owner's finding of 2026-12-22: trees in
                        walkways) — the ONE check `scene.ts` §`scenery` puts
                        every tree, shrub and rock of every placer through
                        first (`scatter.ts`, `street-trees.ts`,
                        `town-trees.ts`, `lot-gardens.ts`): off every pass of
                        the ridden road, every mapped footway, cycleway, park
                        path and steps, and every pavement and door path in
                        view, by all it has in leaf at or below head height
                        (`LOW_REACH_METRES`, each shape's measured outline,
                        held to the models by `walked-ground.test.ts`) and
                        never less than `TRUNK_CLEAR_METRES`. A PLANTED tree
                        on a footway is moved straight back from the road, up
                        to `PLANTED_SHIFT_MOST_METRES`; one with nowhere to
                        go, and anything natural, is left out. ⚠️ It reads the
                        CORRIDOR's footways, not the pieces a frame has in
                        reach, so no tree is cleared as the rider nears. Side
                        roads, rail, driveways and aprons stay
                        `clearOfSideRoads`' and `clearOfMappedBuildings`'.
                        `trees-on-surfaces.test.ts` counts every tree of every
                        frame against every surface, on the rides of
                        `trees-on-surfaces-rides-testing.ts`. Lever
                        `-walked-ground`, page `town=footways`
    src/game/litter.ts  a village's litter (#1274, owner ruling 2026-11-05) —
                        Poly Haven's `trashbag` beside some bins and one
                        `old_tyre` laid flat by a lamp post, placed from the
                        street's own furniture (never a new placement), never
                        by a front path, none on a city centre's street.
                        Realistic only: merged into `FurnitureBelt`'s painted
                        mesh and admitted only beside an anchor the frame
                        draws, so 0 calls; ≤ `LITTER_CAPACITY` a frame,
                        inside `REALISTIC_STREET_TRIANGLES`. Lever `-litter`
    src/game/streets.ts §`FurnitureLook`
                        a street's furniture drawn as a second shape (#4668):
                        a street seat, a metal can, a bike rack, a blank sign,
                        and beside a park its lamp and a marker post. A look
                        is never a piece more: the kinds, their places and the
                        stylised world are unmoved. Realistic only, in
                        `FurnitureBelt`'s painted mesh, counted as its kind
                        and no heavier, so 0 calls and no ceiling moved; off
                        with the litter's rung (`FurnitureBelt.setLooks`)
    src/game/chain-link.ts
                        the chain-link fence (#1274, owner ruling 2026-11-05)
                        — along mapped `industrial`, `school` and `pitch`
                        outlines within 40 m of the road, a ground drawn to
                        the road's line fenced on the field verge's line;
                        `fence` items with `ScatterItem.chainLink`, built once
                        a route by `MappedTown.chainLinkAt`, in the
                        boundaries' budget. ⚠️ Drawn IN the field fence's one
                        instanced mesh (`ScatterFold`: both shapes, the vertex
                        shader folds the other away; the wire a cut-out of the
                        kit's opacity map), so 0 new calls, and every
                        realistic fence instance submits both shapes. A field
                        fence keeps its planks. No corridor, none. Lever
                        `-chain-link`, page `town=grounds`
    src/game/people.ts  people walking and running (#1541) — on a village's
                        pavements and front paths (`streets.ts`'s `walks`
                        and `DoorPath.walk`) and the mapped footways, never
                        on the carriageway: every line is broken, and every
                        person dropped, within `PERSON_CLEARANCE_METRES`
                        (3.8) of ANY stretch of the drawn road. ⚠️ Since
                        #2728 a mapped footway's walkers stand on the drawn
                        ground (`landform.ts` §`standingOnGround`, as the
                        scenery does): their `y` from `groundOf` knew nothing
                        of a seam, a fold or a dip between two far points, and
                        they walked in the sky. Where each is
                        is a function of the ride's clock, seeded per line and
                        slot; density by village size and land use; runners
                        only on paths and in parks. ≤ 16 people within 60 m,
                        ≤ 32 more to 150 m. ⚠️ `SceneInput.people` is
                        optional the UNSAFE way round (absent places nobody):
                        `realistic-choice.test.tsx` §"#1541" reads what
                        `GameView` asks for. `peopleOnTheRoad` is the browser
                        gate's control. ⚠️ Since #5034 the bodies are twelve
                        of MICROSOFT'S ROCKETBOX avatars, walking and
                        standing by that library's own movements (MIT, ADR
                        0121; `REALISTIC_PEOPLE`: `people.bin` and three
                        pictures). `process_rocketbox.py` reads the pinned
                        FBX and paints out maker's marks,
                        `tools/realistic/rocketbox-people.ts` cuts three
                        levels and packs the file (`people-file.ts`). Who
                        somebody is goes by the SEASON the trees are drawn in
                        (`people.ts` §`PEOPLE_BODIES`, §`dressedFor`): what
                        they wear is a photograph, not a colour, so a summer
                        walker and a winter one are different people; the
                        script-made hats and scarves are winter's alone.
                        `people-cast.ts` keeps the same person from being
                        twice on a street, on either pavement: somebody there
                        is nobody left to be is NOT DRAWN, so fewer people are
                        seen than `peopleAt` places.
                        `people-rig.ts` §`posePerson` poses everybody in view
                        on the CPU every frame — a walk by METRES gone, so no
                        foot slides; the run, the sit and the greetings' arms
                        are `gait.ts`'s, for want of the library's. Since
                        #5035 those who stand and sit look about, most watch
                        the rider by, and some clap, wave or cheer
                        (`still-people.ts` §`greetingOf`: most of a gantry's
                        spectators, one in eight outside a shop). How far
                        into it each is, is `people-acts.ts` §`PeopleActs`,
                        the one thing about people with a MEMORY: eased by
                        the ride's clock, so nobody snaps; none of it under
                        reduced motion. Which level is
                        `people-levels.ts`: ≤ `PEOPLE_ROOM_TRIANGLES`, a
                        change always over some metres, whole within
                        `SOLID_METRES`. Still ONE call for everybody near and
                        far, realistic top rung only
                        (`QualitySettings.people`): an instance is a CHUNK of
                        32 triangles, and the vertex shader looks each vertex
                        up (`people-body.ts`; the tables ≤
                        `PERSON_ANIMATION_MAX_BYTES`). ⚠️ All chunks share one
                        INDEX, so each is cut to one shape, 56 vertices
                        (`people-chunks.ts`), and the pipeline puts a body's
                        triangles in the order that fits it
                        (`tools/realistic/arrange-triangles.ts`): a body in
                        any other order throws as it loads. `levers=-people` is the
                        tablet's cost pair (validation 0002 Part AJ). ⚠️ The
                        chunk's geometry carries a `normal` attribute the
                        shader never reads: without one, three compiles a
                        standard material FLAT_SHADED and every triangle is
                        lit as a facet (the owner's look of PR #1615). ⚠️ A
                        skin TONE is not an albedo (PR #2844): a scenery
                        cyclist's goes through `people-body.ts`
                        §`skinAlbedo`, and the photographed skins through its
                        own correction in `PEOPLE_COLOUR_GLSL`
    src/game/scenery-cyclists.ts
                        other cyclists on the road (#2722) — oncoming, slower
                        (caught) and faster (overtaking), a few a ride, more on
                        a town's road, seeded from the route. Where each is is
                        a function of the rider's DRAWN distance, so every
                        encounter happens at its meeting point. Each kind has
                        its lane (`LANES`); level with the rider it moves
                        clear by 1.2 m (`clearLateral`), never into the other
                        half. ⚠️ SCENERY ONLY (the owner's ruling): not
                        markers, no draft, no race standing, no trainer —
                        `scenery-cyclists.test.ts` holds who may import it and
                        `scenery-cyclists-trainer.test.tsx` the trainer's
                        writes on and off. Placed only when `GameView` says
                        `sceneryCyclists` (a free ride, a workout or the pacer;
                        a group ride, `groupRide`, only the oncoming ones) AND
                        the rung draws people, never beside a ghost, room, race
                        or Delivery round; clear of every drawn rider (#4363).
                        Drawn as instances: MakeHuman's body in the rider's own
                        build (`REALISTIC_CYCLIST`, `process_people.py`; the
                        rider's skeleton fits it) seated by
                        `RealisticRiderBelt` §`ridingPose` at
                        `three-renderer.ts` §`RIDE_PHASES`, in the people's
                        tables and call, on the cheaper of the riders' two
                        bicycles — no call of its body's own beside people,
                        and two for the bicycles where nobody else is on one
    src/game/cross-streets.ts
                        cross streets (#1565) — a side road 60 m off the
                        route at each junction where a mapped street
                        (`WorldCorridor.streets`, #1544's decoder keeps them
                        since #1565) leaves the route at grade — never a
                        bridge, a tunnel or a `highway` — and one crossroads at
                        every procedural village's centre, whose middle plots
                        are empty for it (`settlements.ts`). ⚠️ **Drawn in the
                        ROAD's material** by one mesh in both worlds
                        (`three-renderer.ts` §`SideRoadBelt`); it blends from
                        the road's height to the ground's and then follows the
                        ground, never held level over it (#1993), and it fades
                        by narrowing and sinking under the ground, not by
                        transparency. Every
                        scatter item, structure and billboard in view is kept
                        off it (`clearOfSideRoads`), and a village's pavement
                        is broken at its crossroads with dropped kerbs.
                        ⚠️ **Since #4357 laid on THIS FRAME's drawn ground**
                        (`nearby-streets.ts` §`layOnDrawnGround`), each vertex
                        its share of it (`SideRoadLaying.shares`: 0 on the
                        carriageway, 1 past the ramp), so the mouth still meets
                        the road; and no junction past the far end of the road
                        the frame draws (`sideRoadsAt`'s `ahead` 0): on a tight
                        hairpin's stacked legs an arm stood up to 81 m off the
                        ground, its mouth 34 m over another pass's. Behind the
                        near end, and within 10 m of either end, a junction is
                        taken off when its road holds it more than 1 m off the
                        ground drawn under it (§`armsOnTheDrawnRoad`, off until
                        its mouth is back on the drawn road): descending a
                        hairpin the leg just ridden is above, and a mouth
                        stood 10 m in the air, in view. ⚠️ The laying reads
                        the ground under every arm vertex every frame: 0.8 ms
                        of a 2.6 ms `sceneFrame` in a dense town on the
                        development machine, not measured on a tablet.
                        ⚠️ **Since #4740 a vertex over no drawn ground takes
                        the ground of the nearer IN PLAN of the two vertices
                        listed either side of it that have some**
                        (`nearby-streets.ts` §`carryAlong`), not the nearer
                        in the list: an arm's mesh is its ribbon, then its
                        skirts' feet back at its mouth, then the next arm,
                        and the end of a farm track past the ground's edge
                        took a foot's ground from 60 m behind it and stood
                        4.6 m over its row, a pale sail on a hillside
                        (`side-road-arm-end.test.ts`).
                        ⚠️ **Since #2660 a level crossing** wherever a mapped
                        railway (`WorldCorridor.rails`) crosses the route at
                        grade (§`levelCrossings`) is FOUND here; since #3253
                        `rail-track.ts` draws it, and `scene.ts` hands
                        `sideRoadsAt` none. Since #3270 a line at grade whose
                        end meets a bridge's or a tunnel's end makes none
                        there: a real map cuts a short bridge's line within a
                        junction's reach of the road.
                        ⚠️ **Since #2695 an unpaved way** wherever a mapped
                        `track` or `bridleway` (`WorldCorridor.paths`) leaves
                        the route (§`mappedTracks`): gravel or earth, 3 m or
                        2 m wide, no give-way line, joined as a side road is,
                        in the same mesh under the same frame bound
    src/game/rail-track.ts
                        railway track (#3253, ADR 0099 D-1: built in code, no
                        model and no texture) — every mapped line of
                        `WorldCorridor.rails` at grade or on a bridge, out to
                        the fog: a ballast bed with shoulders, sleepers every
                        0.6 m and two rails at standard gauge; at a level
                        crossing the road's surface across the bed and a
                        crossbuck each way before the nearest track (#3270:
                        of two or three), with lights and a gate ONLY where
                        `WorldCorridor.railCrossings` tags them (⚠️ no decoder
                        fills that yet, so a real map's crossings are
                        crossbucks alone); on a bridge a deck carrying the
                        same track on a plate girder with its ballast's edge
                        and a railing, on capped piers, level across its span;
                        where it crosses the route its track is lifted so its
                        girder is at least 5.25 m over the ROAD's own height
                        at the road's highest point under it, at any angle
                        (6.8 m to the track square to a level road; more
                        elsewhere under a long skew bridge, whose deck is
                        straight and does not follow the road); an open span
                        32 m each side, less where the mapped bridge ends
                        sooner (where an abutment has room there: #3270, else
                        on along the track joined to it to where one first
                        does, found to a quarter metre, so a square bridge's
                        two sides end as far out: #3454)
                        and more for as far as the road runs under it,
                        ending in a grass embankment that falls at 1 in 2 —
                        at a short abutment where one stands on its seat
                        clear of the road, else at a grass end (never a
                        concrete face down to the ground: on a short bridge
                        at a skew of about 14 to 45 degrees none has room
                        for its seat within the span, #3525), or open — none of
                        it on the carriageway; a
                        `disused` line rusted and grown over, with no sign at
                        its crossing. ⚠️ **Grounded on
                        `cross-streets.ts` §`standingBesideRoad`**, the one
                        formula a side road stands on: never a height of its
                        own. ⚠️ **Side roads, not a belt of its own**:
                        `scene.ts` appends the pieces in view to the frame's
                        `sideRoads`, so `SideRoadBelt` draws them in its ONE
                        call and the clearances keep the scenery off. At most
                        `realistic-budget.ts` §`REALISTIC_RAIL_TRACK_TRIANGLES`
                        a frame, chosen again every 40 m. Page `town=rail`.
    src/game/turnarounds.ts
                        where a route turns back at ONE point (#4796): the
                        one answer the three things below read. ⚠️ **Read
                        across a step of the grid, not at a sample**: a
                        profile is its route sampled again every 10 m, so a
                        recorded turning point lies inside a step as a rule,
                        and is put back from the chord before the step and
                        the chord after it (150° or more between them).
                        §`tipX`/`tipZ` is where the DRAWN road ends, 5 m to
                        6.3 m short of the turning point. A lap's joint too.
                        ⚠️ **Kept by the origin's values, never the object**:
                        a route ride hands over a new origin every frame.
                        ⚠️ **A route ride only** (§`turningPlaceTurns`): an
                        open-world view turns round where the rider pressed,
                        in the middle of a street drawn on both ways.
                        ⚠️ **A turnaround is not always an END**: hill
                        repeats with different turning points, or a recording
                        that steps back, ride on through it on another pass
                        (§`beyond`). The street and junction readers take
                        §`roadEndTurns`, which leaves those out over the
                        whole route; the apron is left out only of a frame
                        that draws the road on through; a group goes round
                        either way.
    src/game/turning-place.ts
                        the end of a road that turns back (#4796): a round
                        apron of tarmac about the tip of the fold, level with
                        the road to 5 m (2 cm over it) and down INTO the
                        frame's ground, its rim 0.3 m under it at 6.5 m.
                        ⚠️ **The rim is never set ON the ground**: which of
                        its vertices are over the carriageway changes from
                        frame to frame (the fold's far pass is drawn moved
                        towards the rider's), and a rim on the ground let the
                        verge through the tarmac beside the road. ⚠️ **A side
                        road, not a mesh of its own**: `scene.ts` appends it
                        to the frame's `sideRoads` (`Junction.source`
                        `'turning'`), so `SideRoadBelt` draws it in its ONE
                        call (one more only where the frame has no other side
                        road), 120 triangles a turnaround, `nearby-streets.ts`
                        §`layOnDrawnGround` lays its rim, and the scenery and
                        the road's marker posts keep off it. ⚠️ **The
                        route's own street mapped on past the turn runs out
                        from under it**: `nearby-streets.ts`
                        §`fromATurningPlace` draws it from 4.5 m off the tip
                        (it kept the verge's clearance off the END of the
                        road, 7.5 m of bare ground, the owner's tablet of
                        2026-12-24), and `cross-streets.ts`
                        §`leavesPastATurnaround` makes no junction of it (the
                        fold's heading swings through half a turn there, and
                        the same street was a stub across the end or a fork
                        by where its line lay).
    src/game/group-turn.ts
                        how a GROUP RIDE's riders go round a turnaround
                        (#4796): one arc of 2.3 m about a centre 1.5 m past
                        the tip, a lane on a circle about the same centre at
                        0.4 of its distance from the line, the lean the speed
                        and the circle ask and never past 20°. Drawn across
                        the fold from their own odometers they stood in each
                        other. ⚠️ **Only the route's last straight to the
                        turn is taken as straight** (`turnarounds.ts`
                        §`before`, 10 m to 20 m): further out a rider stays
                        on the road and is only moved across it. The chase
                        camera pivots on the rider (`scene.ts`
                        §`roundTheGroupTurn`). ⚠️ **A drawing, never
                        physics, and a group ride only**: a lap race and a
                        Delivery round still draw a rider on the fold, where
                        the game's events meet them.
    src/game/nearby-streets.ts
                        nearby streets (#2973) — the mapped `ground` streets
                        off the route drawn out to the fog (400 m): a street
                        that never touches the route with its edge off the
                        verge, a cross street run on from 23.5 m off the road
                        (where every stub is still whole, and above it), the
                        driveways and parking aisles at the service width,
                        stopping short of a footprint; none on water or an
                        overpass's road. ⚠️ **Side roads, not a belt of their
                        own**: `scene.ts` appends the pieces in view to the
                        frame's `sideRoads`, so `SideRoadBelt` draws them in the
                        road's material in its ONE call and every clearance
                        keeps the scenery and the people off them. At most 256
                        pieces of 32 triangles a frame, chosen again every 40 m.
                        A footprint on one is dropped `on-street`
                        (`footprint-buildings.ts` rule 3b). `streetRibbon` names
                        no route: #2903's open world draws with it.
                        Lever `-nearby-streets`, page `town=streets`.
                        ⚠️ **Since #4349 laid on THIS FRAME's drawn ground**
                        (§`layOnDrawnGround`, in place, a 2.5 cm hold), not
                        beside the nearest stretch of the route
                        (§`routeGround`), which may be a pass the frame does
                        not draw: between the two legs of a doubled-back
                        descent a street stood up to 270 m off the ground. A
                        way out (`way-roads.ts`) too, and since #4357 a
                        junction's stub, by its share of the ground; a deck
                        and the track keep the heights they were built at. A parked
                        car, a crossing car and a street name read
                        §`drawnStreetGround`, the same ground. A vertex with
                        no ground under it (past the ground's ends, over the
                        carriageway) carries the nearest drawn ground on,
                        never its built height (#4355's review).
                        ⚠️ **Since #3106 only the streets near the road are
                        read**: this file and `cross-streets.ts`
                        §`mappedJunctions` skip every segment off the road's
                        neighbourhood (`road-grid.ts` §`roadNeighbourhood`:
                        72 m for a junction's arm, 440 m for a street in
                        sight) and count none of it against
                        §`STREET_MAX_METRES`. An open-world ride holds nine
                        blocks in the order they were read; where they held
                        more street than the 400 km bound it was spent on
                        blocks a kilometre off, and the blocks ahead of the
                        rider had no stub and no street. And a
                        **fork** — a street leaving the route at under 30°,
                        which has no stub — is drawn from the verge, not from
                        the 23.5 m hand-over a stub covers. ⚠️ Since #4592
                        not where the road bends away from it
                        (`cross-streets.ts` §`bendsAwayFrom`: the route's own
                        street carried straight on past a bend, or a fork
                        just before one): that is a junction with a stub, at
                        15° or more, reaching 23.5 m off 40 m along.
                        ⚠️ **Since #3107 an open-world ride reads them a
                        slice a frame**: `NearbyStreetScan` here and
                        `cross-streets.ts` §`JunctionScan`, one of each a ride
                        (`open-world/road.ts` §`streetScans`, handed to the
                        scene as `SceneInput.streetScans`), read at most 1 000
                        units of street a call and hand on the last whole
                        reading until the new one is whole — the junctions
                        carried onto the new view by how far its start moved.
                        A piece or a junction found again is the same object,
                        so the side road built on it and the renderer's mesh
                        are kept. Read whole, every change of the road's view
                        or of the blocks held read every street inside one
                        frame. A route ride's are read whole, once, as before.
                        A reading's grid of segments (`onNearbyStreet`) is
                        built when a planner of buildings first asks for it.
                        ⚠️ **Since #3119 the scenery along the ways out is
                        placed a few ways a frame** (`scatter.ts`
                        §`WaysOutPlacing`, `StreetScans.ways`): at most
                        `WAYS_PLACED_A_FRAME` (2) new ways a frame, nearest
                        first, all on the ride's first frame; a junction in a
                        dense town hands on ~20 at once. The way roads below
                        still read every way handed on.
                        ⚠️ Since #3105 an open-world ride draws a side
                        street's BRIDGE too, as a deck at the road's level
                        across the water a ground street stops at
                        (`deckGround`, `SideRoad.deck`); a route ride still
                        leaves every bridge to `overpasses.ts`.
    src/game/way-roads.ts
                        way roads (#3106) — every way out of an open-world
                        junction (`SceneInput.waysOut`, the views the rolling
                        route would hand out, which is what the junction
                        prompt offers) drawn as road from its junction to the
                        view's reach, wherever neither the road nor a side
                        road of the frame already covers it: a fork's mouth, a
                        street mapped on a bridge from the junction, a way too
                        short for a stub. Nothing where the streets' own
                        drawing is whole. Side roads, so the one mesh draws
                        them and the scenery is kept off them; worked out
                        again when the ways, the side roads or the reach in
                        40 m steps change; at most 1 024 stations a frame.
                        Off with the `-nearby-streets` lever.
                        ⚠️ **Since #3123 also the road turned off**: once
                        the rider passes a junction where the route left
                        the road it came along (`open-world/road.ts`
                        §`turnedOff`, `SceneInput.turnedOff`), that road on
                        past the junction and back from it, 400 m each way,
                        read right after the next junction's ways. The road
                        covers it only where the frame draws the road (from
                        60 m behind the rider, in 40 m steps): the road back
                        is the route still, which nothing else draws
    src/game/junction-surface.ts
                        junction surfaces (#3133) — a junction an open-world
                        ride turns through (the way taken turns 30° or more,
                        chosen or the default: `open-world/road.ts`
                        §`junctionsTurned`, `SceneInput.junctionsTurned`)
                        drawn as the streets meeting there and not as one
                        road bending: every arm to its own width (the route's
                        7 m, a way not taken at its street's class) from the
                        graph's node to its mouth, the square where they
                        overlap, and each corner rounded to 6 m (less at a
                        narrow angle; straight along the top of a T). One
                        side road a junction, a fan of about 36 triangles, at
                        the road's level lifted as a nearby street is, kept
                        from 400 m behind the rider to the view's reach.
                        ⚠️ **The road's lines stop at the mouth**: between the
                        mouths of the way in and the way taken `terrain.ts`
                        §`roadCorridor` (`unpainted`) paints no edge line and
                        no centre-line mark. A junction ridden straight
                        through is unchanged
    src/game/overpasses.ts
                        overpasses and underpasses (#2661) — where a mapped
                        street on a bridge crosses the route, a level deck 5 m
                        over the road with parapets and a seat under each end;
                        where one in a tunnel under 80 m long crosses it, a
                        parapet along each edge of the road. ⚠️ **Boxes in
                        `three-renderer.ts` §`BridgeBelt`**, handed in with the
                        streams' bridges (`scene.ts` §`water`), so no new
                        structure: the belt's 128 boxes bound them and the
                        streams' come first. ⚠️ **Since #2699 an overpass is
                        not in the stone**: its deck wears the road's colour,
                        its edge beams (proud of the deck, hanging below it,
                        rising as the parapet) and seats a concrete grey,
                        in the belt's second instanced box
                        (`BridgeBelt.overpassMesh`), one draw call more on a
                        frame with one in view. ⚠️ **Since the owner's "there
                        are no roads connected to it" (#2699) its street runs
                        on off both ends of the deck**: one strip an overpass in
                        the side roads' mesh (`SideRoadBelt`, the road's own
                        material, no draw call more), over the deck's top and
                        up to 160 m past each end, one straight ramp from the
                        deck at 6 % or steeper that is on the ground where its
                        fade begins, then fading into the ground. It follows
                        the mapped street through the ways meeting it end to
                        end on the land read only while that street heads away
                        from the route (a frontage road beside it is not
                        followed), then its last heading; stops short of the
                        carriageway and water; and the scenery is kept off it.
                        ⚠️ **Since #2699's third round, slopes, not walls**:
                        nothing but the bridge is over a metre up within 15 m
                        of the carriageway's edge, and the approach stands on a
                        1 : 2 embankment in the ground's own material
                        (`TerrainBelt.embankmentMesh`, a normal for each face,
                        one draw call more on a frame with one in view).
                        ⚠️ **Since the fourth round, no blocks**: each end of
                        the deck stands on a seat showing 1.2 m, in a grassy
                        spill-through bank that comes up under the deck and
                        wraps round its corners (§`spillThrough`, a height
                        field in the same mesh); each end reaches as far as
                        its bank needs to be down to a metre by the verge's
                        line (about 26 m off the edge on level ground), and an
                        approach falls no steeper than 1 : 2
    src/game/buildings.ts
                        the buildings as SHAPES (#500) — walls with their doors
                        and windows cut in, recessed and framed, eaves that
                        overhang, a ridge, a plinth, a house's chimney, and two
                        proportions a kind; pure, and naming no rendering
                        library. ⚠️ **Both worlds draw its SAME triangles**, the
                        stylised painting each role and the realistic dressing
                        it (`realistic-assets.ts` §`REALISTIC_BUILDING_SURFACES`),
                        which is what keeps "a realistic structure is no heavier
                        than the stylised one" true; and every vertex stays in
                        `settlements.ts` §`STRUCTURE_FOOTPRINTS`, which is why
                        the arrangement digest did not move. Which shape a
                        building wears is its seeded `variant`, so windows
                        cannot vary house by house beyond that: every house of
                        a shape is one instanced mesh. The realistic HOUSE is
                        this file's too; the stylised one is still Kenney's
    src/game/billboards.ts
                        the game's billboards (#966) — at a boundary between
                        two settlement sites, never on a bend's inside (the
                        outside, or none where the bend is tight), held off
                        every stretch of the road by `settlements.ts`
                        §`footprintClearance`, clear of every structure, and
                        COUNTED in the structures budget (`scene.ts`). Not a
                        structure kind, so the arrangement digest did not
                        move. `logo-board.ts` is the board itself — the same
                        shape on every gate's beam, the start's and, since
                        #978, the finish's (`carriesTheLogo`) — and
                        `three-renderer.ts` §`LogoBelt` draws every board in a
                        frame in ONE call, in both worlds. ⚠️ Since #966 the
                        stylised world draws the gantries too (unlettered:
                        their banner atlas would be a second texture), and
                        NOT the "to go" board before a line, which unlettered
                        would be a bare post
    src/game/course-dressing.ts
                        the course dressing (#2389) — an arch over the road, a
                        banner on each verge and an avenue of flags, a
                        STATION at a settlement-site boundary as a billboard
                        is (where no village can be), from the route and the
                        seed alone, each station placed once a ride. Every
                        piece off every stretch of the road, the water, a
                        tight bend, every structure and built-up, bare or wet
                        mapped land; an arch's beam 4.6 m clear of the road and
                        never over another stretch of it; `scene.ts` clears the
                        frame's side roads, mapped buildings and their
                        driveways, signs and billboards, and the roadside's
                        marker posts give way to it (`clearOfDressing`).
                        ⚠️ **A frame holds a station WHOLE, by its middle**
                        (`courseDressingAt`): piece by piece the belt below
                        rebuilt 70 times in 6 km, now once as a station comes
                        into reach and once as it leaves. ⚠️ No two parts of a
                        piece share a face in two colours (it shimmers): an
                        arch's posts stop under its beam.
                        Boxes from numbers, coloured by vertex, so no
                        ASSETS.toml row. ⚠️ **Drawn INSIDE the decoration
                        belt's one call** (`three-renderer.ts`
                        §`DecorationBelt`), on the rungs that draw the
                        holiday's, under its share
                        `realistic-budget.ts` §`COURSE_DRESSING_TRIANGLES` of
                        the belt's 12 000: no village frame's call count moves
                        (each is measured on Halloween with that belt drawn),
                        but a wooded frame with a station in view and no
                        holiday draws the belt for it — the owner's page at
                        `at=2550` makes 35 calls since, AT
                        `REALISTIC_WOODED_DRAW_CALLS` (34 with
                        `levers=-dressing`)
    src/game/seeded.ts  the hash every seeded, stateless placement draws from —
                        moved out of `scatter.ts` by #458, unchanged to the bit
    src/game/instance-tint.ts
                        the realistic world's seeded per-instance tint (#621) —
                        hue, saturation and brightness drawn from `seeded.ts`,
                        keyed by where an item stands, bounded HERE because
                        `SCENERY_PALETTE` does not cover the realistic path
                        (ADR 0026 D-10), and carried as ONE float in the
                        instance colour's third channel. ⚠️ A tree's first two
                        channels are its #617 hand-over keep, so
                        `three-renderer.ts` §`withInstanceChannels` takes
                        three's own tint by the instance colour out of every
                        realistic material; the stylised belt allocates no
                        instance colour at all
    src/game/road-wear.ts, ground-blend.ts, foliage-light.ts
                        the realistic world's surfaces (#870: #628, #627, #630)
                        — where the road is worn and by how much (every colour
                        term clamped to 0.04, solved from the 3.889 : 1 the
                        road reads with the wear off, with 0.01 left for the
                        wheel track's specular term, to keep 3.5 : 1 — ⚠️ the
                        first cut solved 0.06 from a stale 3.97, whose worst
                        case was 3.449, #879's review), which surface the
                        ground is by verge, slope
                        and tree line, and the far band's light and the
                        foliage's breeze. ⚠️ **The breeze is VISUAL and reads
                        no rider's wind** (#326), runs on the ride's clock, and
                        grows the near-plane cull by its reach (`near-field.ts`
                        §`nearPyramid`'s `grow`); the `?realistic&trees` load
                        measures in still air (`foliageStillOf`)
    src/game/gantry.ts, gantry-wording.ts, banner-atlas.ts
                        the start and finish gantries (#679) — at the lines and
                        nowhere else (`SceneFrame.lines` is empty away from
                        one), every word in ONE module, lettered at load from
                        the map's own `0-255.pbf`: no font, no binary and no
                        ASSETS.toml row of their own. ⚠️ A distance on a
                        board is `units/format.ts`', never typed. ⚠️ Every
                        barrier piece stands on the DRAWN road at its own
                        route distance (`PlacedStand.boxes`), never along the
                        line's tangent, which on a 60 m circuit put one on the
                        centre line (#879's review); a banner that cannot be
                        lettered costs the banners, never the realistic world
                        (`three-renderer.ts` §`bannersOf`)
    src/game/route-fixtures-testing.ts
                        routes built from arithmetic for the landform, the water
                        and the settlements to be asserted over — a hill, a
                        valley, a hairpin, a circuit. Test support, never shipped
    src/game/sensors.ts the four metric states the ride controller reports,
                        mapped to the three things a HUD renders
    src/game/simulated-rider.ts
                        the simulated rider (#1992), a developer's debug mode:
                        `#/game?simulate=<watts>` (with `&speedup=<1–32>` and
                        `&at=<metres>`) rides a rider's own route at a steady
                        power with no trainer or sensor, faster than real time
                        and from a distance if asked. `GameView` §`useSimulatedRide`
                        builds the ride with NO trainer port, room or rooms and
                        no Delivery round, so nothing is written to a machine,
                        recorded, saved or posted; the HUD's `oyl-hud__simulated`
                        line marks it. `simulated-rider-wiring.test.tsx` holds it.
                        The picker offers the same ride as *Preview without a
                        trainer* (PR #2113's ruling; `StageChooser.tsx`
                        §`PreviewControl`): a power and a 1–8× speed-up, ridden
                        on a NEW screen `GameView` mounts with none of those
                        ports; ending it mounts an ordinary picker again.
                        Since #3210 (owner ruling 2026-11-25) it invents a
                        cadence and heart rate, live and paired, so the HUD
                        shows both and the legs turn (`&cadence=`, `&hr=`
                        fix them); they reach no recording, by the same
                        absent ports.
    src/game/simulated-body.ts
                        the invented cadence and heart rate (#3210): ~86–94
                        rpm on the flat, 70–80 on a steep climb, a spin-up on
                        a surge, nought within 2 s of no power; heart rate
                        from 70 bpm at rest, lagging power by tens of seconds
                        and settling a step up in 2–3 min (#3215) towards the
                        rider's own thresholds (else 250 W / 170
                        bpm). Seeded wobble, no jumps; `simulated-body.test.ts`
                        pins the curves.
    src/game/capture-scene.ts
                        capture mode (#3152): `#/game?capture=<scene>` is a
                        simulated ride whose power, cadence and heart rate
                        follow a scene's script, with no simulated mark on the
                        HUD, for `tools/capture/`'s frame-stepped 1080p60
                        render of the real app. The same absent ports as the
                        simulated rider; `capture-wiring.test.tsx` holds the
                        stepped clock. Read only in a `--mode capture` build;
                        `tools/capture/capture-stays-out.ts` fails a product
                        build that carries a scene (found by the id mark
                        `oyl-capture-scene:`, #3153). #3153's scenes: Delivery
                        on a built-in level, a lap race on a built-in circuit,
                        a workout and the pacer — a seed only a scene sets,
                        scripted presses (`CaptureCues`), an event log the
                        tool writes beside the video (`CaptureLog`), and an
                        in-memory store (`captureStorage`) so no rider data is
                        read or written. `capture-modes-wiring.test.tsx`.
                        `docs/demo-video.md` §"Capture mode"
    src/game/capture-recording.ts
                        a capture ride's Moving, Elapsed, ride-so-far and
                        Calories, folded in memory by `recording/totals.ts`
                        §`rideTotals` from the readings it rode, never stored;
                        and its laps over a course's line (#3153)
    src/game/capture-film.ts
                        a film shot's camera (#4937): a path, a target, a lens
                        and an ease, written as a `CameraPose` so culling
                        follows it, and why it may not stand where it is
                        (`filmFault`; plants are `GameView.filmCut`). Capture
                        build only, as the scenes are: `capture-stays-out.ts`
                        finds it by `oyl-capture-film:`, and `three-renderer.ts`
                        §`FilmGate`, which averages the draws, by `oyl-film-`.
                        `capture-film-wiring.test.tsx`, `film-gate.test.ts`,
                        `film.browser.spec.ts`; `docs/demo-video.md` §"Film shots"
    src/game/capture-room.ts
                        a capture scene's scripted group-ride room (#4937):
                        the two ports `GameView` reaches a room through, over a
                        script of where the others are, with the draft worked
                        out by `@onyourleft/physics` §`fieldDraftFactors` and
                        never written down. No instance, no request, no names.
                        Capture build only; found by `oyl-capture-room:`.
                        `capture-room.test.ts`, `capture-room-wiring.test.tsx`
    src/game/capture-free-ride.ts
                        a free-ride capture (#3154): the command's start, read
                        from `start=` in a capture build only, and the
                        placeholder street names a capture shows every street
                        by — handed to the open-world session's one source of
                        names (`session.ts` §`renamedStreets`,
                        `ride.ts` §`OpenWorldSessionExtras`), so the road's
                        painted names and the junction prompt both read them.
                        `capture-free-ride-wiring.test.tsx`
    src/game/capture-workout.ts
                        a capture's workout (#3153): the Ride screen's built-in
                        address, tailored and expanded as a rider's is, held at
                        its ERG target on the ride's clock and drawn by
                        `WorkoutStrip`. Writes to nothing
    src/game/ghost-source.ts
                        which attempt a rider races, and how a ghost's distance
                        is integrated when no distance channel exists
    src/game/ghost-outcome.ts
                        how the race against that attempt ended (#259) — the
                        one answer in game/ that is LATCHED rather than derived
                        from the current state, why re-deriving it congratulates
                        a slower rider who keeps pedalling, and the one case it
                        gets wrong with the bound on it. `GameView` holds the
                        single frame of memory and clears it in `start`
```

### Composing a built-in route (#4645)

A built-in route may have a **composition file**: what is planted and set out by eye beside it, as
rows (`apps/web/src/game/composed/data/<preset>.json`; the format is `composition-file.ts`).
Central Park has the first. A second route needs a second file and no code: `compositions.ts` finds
it by its name, `composed-scenery.ts` stands it, and `composition-file.test.ts` reads every file
there is.

- **Where the file covers the route, nothing generated is planted.** The rows are all there is, so a
  stretch with no row is bare on purpose (a lawn).
- **The map has the last word, and is never in the file.** A row says where something is wanted. The
  ride's own map keeps it off roads, footways, water, pitches, playgrounds and buildings, on the
  device. So never measure where a path or a lake is off a picture and write a row to it: use
  `water: "only"` or `"never"`, or `on`.
- **The file is published under OpenStreetMap's licence, the ODbL 1.0**, by the owner's ruling of
  2026-12-25 (ADR 0118, _Amendments_): Central Park's, and each of the other nine as it is finished.
  So every file carries the `licence` block of `composition-file.ts` §`COMPOSITION_LICENCE`, word for
  word, `© OpenStreetMap contributors` included (the reader refuses a file without it), and is named
  in `ASSETS.toml` under `ODbL-1.0` with its digest, taken again whenever a row changes. The one
  notice, `data/LICENCE-ODbL.txt`, covers them all. The code stays `AGPL-3.0-or-later`.
- **The pictures of steps 3, 5 and 6 are drawn over that map**, so what is changed after looking at them
  is not free of it. A row put in because of what a picture showed of the map (more trees where the
  paths leave the edge bare) says `"rests": "pictures"`, and the route's entry in `docs/odbl.md` says
  how many there are.
- **Every row says what it rests on**: the id of a written, open source listed in the file, `eye`, or
  `pictures` (above, and it wins over the other two). Never a photograph, street-level imagery or
  satellite imagery.
- **Only the eight nearest shrubs and twelve nearest rocks are drawn**, and a rung has one budget for
  all scenery, nearest first. A shrub row `seen` past about 55 m spends that budget on nothing.
- **Of two pieces of furniture nearer than 2.5 m, the one whose row the file names first stands**, and the
  other is left out. So the lamps are named before the benches.
- **None stands along a guard rail**, which is placed by rule from the ground (`roadside-safety.ts`), so a
  row may run on past one. No bench stands across the road from one either: its view would be the rail.
- **`covers` takes the made-up village and farmstead out whole** on a ride with no map
  (`land-class.ts` §`LandClassMask.keptOpen`): houses, shops, church, street and crossroads. And the
  made-up hedges, fences and field walls, with a map or without (`scene.ts` §`boundariesUncomposed`).
- Wide trees (oak, maple) need 5 m or more to a footway; plane and hornbeam fit beside one.

The steps, with what each took for Central Park (9.8 km, 104 rows of plants and 4 of furniture) when an agent did
it on 2026-12-24, on a desktop (steps 1, 4 and 5 off the files' own times, the rest rounded up):

| Step                                                                                                                      | How                  | Time               |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------ |
| 1. Read what is known of the place, in open written sources                                                               | by eye               | 13 min with step 4 |
| 2. Fetch its named places as a table (Wikidata, CC0), and put them on the route: `composition:look -- <preset> --places`  | command              | 2 min              |
| 3. The "before" pictures: `composition:look -- <preset> --only before --out DIR`                                          | command              | 1 min              |
| 4. Write the rows, stretch by stretch, from the table and the sources                                                     | by eye               | in step 1's        |
| 5. Look at 24 places, change rows, look again (six rounds); mark a row the map's drawing led to `pictures`                | command, then by eye | 9 min              |
| 6. Look again at other seasons and skies, and every 8 m along two stretches                                               | command, then by eye | 5 min              |
| 7. `composition:look -- <preset> --cost`, and thin what is over                                                           | command              | 2 min              |
| 8. The file's digest in `ASSETS.toml`, then the tests: `composition-file.test.ts` holds the file, `check:repo` the digest | command              | 1 min              |

The stored light of ADR 0118, where a route has one, is worked out again after its planting changes,
and last. `light:bake` finds the route's composition by its name, as a ride does. A ride tells whether
its light is still its own by the plants 40 m round it, so the planting is carried 50 m behind the rider
(`composed-scenery.ts` §`COMPOSED_BEHIND_METRES`): carried less, the light turns off and on.
