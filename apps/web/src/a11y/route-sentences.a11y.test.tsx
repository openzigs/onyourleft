// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * No sentence is lost — #666's first criterion.
 *
 * #666 tucks each screen's longer explanation into a `<details>` beneath its
 * controls, and the owner's ruling is that **nothing is deleted**. So every
 * sentence each route rendered on `main` — both of
 * `testing/populated-shell.tsx`'s fixtures, and the Files screen with a store
 * behind it — is recorded in `route-sentences.snapshot.json`, and every one of
 * them must still render on the SAME route, visible or tucked.
 *
 * ## The record, and why it is not rewritten by this test
 *
 * The snapshot was taken on `main` at `e6cd2cb`, before any screen was
 * changed, with `OYL_RECORD_ROUTE_SENTENCES=1` (see `.env.example`). Without
 * that variable this file only READS it. A record this test rewrote on every
 * run would agree with whatever the screens say today, which is the test that
 * cannot fail. Rewording a sentence is a real change and is done by editing
 * the record in the same commit, where a reviewer sees both halves.
 *
 * Since #670 a `list-detail` route's populated walk is read twice — the list,
 * and the same route with the fixture's item selected — because the list's
 * columns became the selected item's facts and actions. Three sentences were
 * edited in the record in #670's commit rather than lost: the Routes screen's
 * empty list said to import "above" (the import is beside it or below it
 * now), the Workouts builder said to add a block "above" (the block form
 * follows *Save workout* now), and the Workouts table's "Actions" column
 * heading is gone with the table.
 *
 * ⚠️ **Re-recorded by #746, with the reader made the recorder's collection.**
 * A sentence is now found only as a sentence the collection produced — not as
 * a substring of any block, which the reader used to accept — and the record
 * must EQUAL what the recorder would write here. The re-record reordered the
 * sentences #666 and #670 moved and added what the screens had gained since
 * (the "More about" summaries — ⓘ help since #1031, whose hidden names
 * "Help with …" are recorded instead — the Appearance section, the Activities
 * list–detail prompt, the Basis transcoder's credit). It dropped two lines,
 * each still said in other words it records: "Draw a route", the `<h2>` #670
 * removed when the drawing link moved to the head of the list ("Draw a route on
 * this device — …" is recorded), which the old reader passed only as a
 * substring of that sentence; and #745's hand-edited kit sentence, which
 * renders after its warning's "No local store:" label in one block and is
 * recorded so.
 *
 * ⚠️ **Re-recorded by #943**, when the empty states became
 * `design/EmptyState.tsx`. Every empty-state sentence is still recorded, in
 * the same words; each screen gained a heading over it ("Your first ride" and
 * so on) and its action moved into it, which reorders a few lines. Two lines
 * changed on Activities' empty walk and are not lost words: "Start a ride
 * Import or export files" is now two lines, because *Start a ride* is the
 * empty state's action and no longer shares a paragraph with the import; and
 * the six column headings of the EMPTY table ("Ride", "Started", "Duration",
 * "Distance (km)", "Avg power (W)", "Actions") are gone with that table — a
 * table with no rows is what the empty state replaces. Every one of them
 * still renders on the populated walk, which this file holds unchanged. One
 * sentence is REWORDED, in the record in the same commit: Segments' "Make one
 * from a ride above." is "below" with no segment yet, because the list moved
 * ahead of the forms to keep its action above the fold. And since #987's
 * review that "below" sentence is said only where there IS a ride with a
 * track below: with none — which is the empty walk — the form below is the
 * *Nothing to cut from* refusal, so pointing at it was false, and the empty
 * state says "No segments yet. A segment is cut from a ride with a track:
 * import one from a file to begin." over a primary *Import a ride* instead.
 * The record's Segments line is that sentence; the "below" one is still in
 * the source, for a device that has a ride to cut from.
 *
 * ⚠️ **Edited by #1244 (its third review), awaiting the owner's approval with
 * that pull request's wording.** Two sentences are REWORDED in the record, in
 * the same commit, because each had become false: the Ride screen's note,
 * "Everything stays on this device.", is "Recorded on this device. Nothing is
 * sent unless you switched that on." (a rider can now switch on re-plans a
 * few lines above it); and the footer under every screen, "… No account, no
 * server: everything here stays on this device.", is "… Your rides are kept
 * on this device." (there has been an account and a server since ADR 0036).
 *
 * ⚠️ **Edited by #1009, the owner's rulings of 2026-10-02.** Camera's note was
 * "Nothing is sent anywhere, and a picture is thrown away once it has been
 * looked at." — false on a screen that offers to send pictures to the rider's
 * own computer and ride text to a hosted model, and its second half false
 * once "keep this ride's pictures" is on. It is REWORDED, in the owner's
 * approved words: "Pictures and ride details stay on this device unless you
 * turn on sending them below." Nothing is lost by it: that a picture is thrown
 * away once looked at is still said, with its exception, by the consent text
 * on the same route (`camera/consent.ts`). And Moderation's two log sentences
 * moved from below the actions to above them, which reorders that route's
 * populated walk and changes no word.
 *
 * ⚠️ **Re-recorded by #1013**, when each section's explanation moved behind
 * its ⓘ (`design/SectionHelp.tsx`). Nothing was lost: every route gained its
 * sections' "Help with …" names, sentences moved order, and Analysis' empty
 * walk says "A ride recorded without a power meter or a strap carries
 * neither." in its Time in zone help, where it used to follow a ride with
 * neither. One sentence is REWORDED, in the record in the same commit: the
 * Routes import's "Turn it on for a circuit…" is read in the section's help
 * now, above the switch rather than under it, so it names the switch — "Turn
 * on “This route is a loop” for a circuit…".
 *
 * ⚠️ **Re-recorded by #1106**, for one added line and nothing else: Files →
 * Erase's list of what an erase cannot reach gains *"a photograph your
 * instance sent on to a hosted service you agreed to, which is a copy that
 * service holds"* (ADR 0029 D-4's second line, true since the side camera's
 * pictures may go on from the rider's instance). No sentence is dropped or
 * reworded.
 *
 * ⚠️ **Re-recorded by #1041**, when Activities became a card per ride at every
 * width and its table went. Nothing was added, and six lines of the populated
 * walk went with the table, none of them a lost word: its column headings
 * "Ride", "Distance (km)", "Avg power (W)" and "Actions" — as #670's Workouts
 * "Actions" and #943's empty-table headings went — whose facts each card
 * names as "Distance" and "Avg power" beside a reading that carries its unit;
 * and the bare cells "123.5" and "234", which are said as the readings
 * "123.5 km" and "234 W" on the card and in the selected ride's summary, both
 * recorded.
 *
 * ⚠️ **Re-recorded by #1312** (its third pass), when the populated ride's
 * laps became laps of a course: five with every figure a lap can state, the
 * third the best and the last a part lap, where there were twelve identical
 * ones. The ride's page gains the six headings a course lap adds, each lap's
 * figures, "3 · Best lap", "5 · Part lap" and the note under the table. What
 * went is the old fixture's own figures and nothing a rider is told: the
 * numbers of laps six to twelve, "1 · Best lap" (the first of twelve equal
 * laps), and the "—" of a lap with no power.
 *
 * ⚠️ **Re-recorded by #1431**, for one added line and nothing else: Files →
 * Erase's list of what goes gains *"every ride in Recently deleted, which
 * cannot be brought back afterwards"*, since a deleted ride is held for 30
 * days. No sentence is dropped or reworded.
 *
 * ⚠️ **Edited by #1442, awaiting the owner's approval with that pull
 * request's wording** (repetition trimmed). The Ride screen had three ways to
 * Devices with nothing paired: the banner's "Pair a sensor" is "Pair a trainer
 * or a sensor", the Trainer card's "No trainer: Pair a smart trainer to
 * control it from here. Pairing is on Devices." and its "Devices" button are
 * one sentence, "No trainer: Pair a smart trainer on Devices to control it
 * from here.", and the Sensors group's "Pair a trainer or a sensor on
 * Devices." link is gone (its "Nothing is paired yet." stays). Activities'
 * line under its title, "Rides recorded on this device, newest first.", is
 * "Your rides, newest first.", because the line under its list says where the
 * rides are. And Routes' "Before you share a route" section, with its ⓘ and
 * its warning, is said beside a CHOSEN route only, where *Who can see it* is:
 * it leaves the empty walk, and moves after "Delete" on the populated one.
 *
 * ⚠️ **Re-recorded by #1439, awaiting the owner's approval with that pull
 * request's wording.** History's chosen ride IS the ride's page now, so the
 * Activities populated walk gains every sentence `activity-detail` has, and
 * loses the summary's own: its "Where" term and "Outdoors, with a track" (the
 * page says "Position" and "Recorded with a GPS track"), and "Open ride
 * details". Both routes gain the chart's axes ("Power (W)", its top, middle
 * and bottom values, "Time into the ride" and three times), each table's
 * "… : the readings as a table" and "Help with A write-up by your model".
 * Two sentences are DROPPED as false or said twice: "This version of the app
 * does not race another rider’s ghost yet. Your answer is kept for when one
 * does." (#331 races one), and the write-up's "It is sent this ride’s
 * numbers, never a picture, and only when you press the button." (the
 * approved paragraph beside the press says it in full). "A finished write-up
 * replaces …" moves behind the section's ⓘ, and is still recorded.
 *
 * ⚠️ **Re-recorded by #664**, when Credits stopped linking the third-party
 * notices (a link opened them over the app in the Android WebView, with no
 * way back) and shows them on the screen instead. One line is ADDED, the
 * disclosure "Read the full notices", and one is REWORDED, in the record in the
 * same commit: "That document ships inside this app, so it opens without a
 * network." is "They ship inside this app, so they open here without a
 * network.", because there is no document to open any more, only the
 * notices on the screen. Nothing is dropped.
 *
 * ⚠️ **Re-recorded by PR #2113 (#1992), awaiting the owner's approval with
 * that pull request's wording**, for added lines and nothing else: the game's
 * picker gains *Preview without a trainer*, its sentence, "Power, watts",
 * "Speed-up" and its four choices, and the button "Preview " and the route's
 * name. No sentence is dropped or reworded.
 *
 * ⚠️ **Re-recorded by #2072, awaiting the owner's approval with that pull
 * request's screenshots**, for added lines and nothing else: the Ride
 * screen's clock gains *Clock* and the time of day beside the moving time,
 * on both walks — `07:05`, the fixed local time this file now reads every
 * route at. No sentence is dropped or reworded.
 *
 * ⚠️ **Re-recorded by #2330, awaiting the owner's approval with that pull
 * request's screenshots**, for two dropped lines and nothing else: the game's
 * picker shows its wind speed and direction boxes only while *Ride in a wind*
 * is on, so "Wind speed, km/h" and "Wind direction, degrees it blows from"
 * are no longer on the populated walk, which leaves the switch off. They are
 * not gone from the product: `wind-wiring.test.tsx` §"#2330" turns the switch
 * on and finds both. Nothing is added or reworded.
 *
 * ⚠️ **Re-recorded by #2304, awaiting the owner's approval with that pull
 * request's screenshots**, for two added lines and nothing else: Workouts'
 * list pane offers its two lists, *Your workouts* and *Built-in workouts*,
 * on both walks. The walks open on the rider's own, so the built-ins'
 * sentences are not on them; `BuiltInWorkouts.test.tsx` reads those. No
 * sentence is dropped or reworded.
 *
 * ⚠️ **Re-recorded by #2358, awaiting the owner's approval with that pull
 * request's screenshots**, for five added lines and nothing else: Devices
 * gains its Controllers section on both walks, with no gamepad listed, so
 * its empty state and the button test's "Nothing has moved yet." are what
 * is recorded. `DevicesView.gamepads.test.tsx` reads a listed pad and the
 * readout. No sentence is dropped or reworded.
 *
 * ⚠️ **Re-recorded by #2358 after the owner's ruling of 2026-11-08 in
 * #2370**, for two reworded lines on Devices on both walks: the heading
 * "Controllers" is now "Game controllers", and "Steers and throws in
 * Delivery." is now "A gamepad such as an Xbox controller steers and throws
 * in Delivery.". Both are lines this pull request added; nothing else moves.
 *
 * ⚠️ **Re-recorded by #2425, awaiting the owner's approval with that pull
 * request**, on Settings on both walks: one line REWORDED, because the switch
 * now also hides a solo ride's draft (ADR 0066 R-13): "Show my draft when
 * riding in a room" is now "Show my draft", and two lines are added to its
 * help to say so. The new *Draft on your own* section (ADR 0066 D-6) adds
 * its heading, its help's name, six help sentences and its switch. Nothing
 * is dropped.
 *
 * ⚠️ **Edited by #2461, awaiting the owner's approval with that pull
 * request**, on Settings on both walks: one line REWORDED and one added,
 * because ADR 0067 D-3.4 extends the *Draft on your own* switch to the lap
 * race. "It changes nothing in a room or a race." is now "It changes nothing
 * in a room.", and a line before it says that in a lap race the rider and the
 * bots draft each other and that the switch turns that off for every racer.
 * Nothing is dropped.
 *
 * ⚠️ **Re-recorded by #2756, with the wording the owner approved in that
 * pull request on 2026-11-18**, on Settings on both walks, one line each. The
 * populated walk's fixture is connected to an instance: the *Connect and keep*
 * card's Instance line said "Connect to an instance, …" on a connected device,
 * and now says "Connected to your server at https://ride.example as Rider."
 * and "See this device’s connection and your devices there.". The empty walk,
 * with nothing connected, now says "Connect to a server, …" in place of
 * "Connect to an instance, …", and the rest of that line is unchanged. Nothing
 * is dropped.
 *
 * ⚠️ **Re-recorded by #2828, the owner's ruling of 2026-11-18, awaiting the
 * owner's approval with that pull request's wording**, on the Instance
 * screen's empty walk only. The screen with no server is now one scan, then
 * one question about where the code came from (`views/ConnectFlow.tsx`), so
 * the walk sees the flow's first step and no other. It gains the step's lead,
 * *Scan a code*, *Paste a code instead* and the expert's *Enter the address
 * yourself*. Fourteen lines went, and none is a lost word. Five are said on
 * the step the rider's answer opens: "Claim your server" and "Claim this
 * server" on the claim's step, whose lead replaces "Setting up your own
 * server? Scan the claim code its setup page shows, or paste the line under
 * it."; "Add this device" on the add-device step. The rest went with the
 * three boxes one scan used to fill: the claim box's label and its own scan
 * button, the card box's label and its hint (both hint sentences still render
 * under the connected screen's card box, `InstanceKeys.tsx`, on the populated
 * walk), the invite sentence beside it, which the question's *Someone
 * invited me* replaces, the card box's scan button, which is *Scan a code*
 * now, and the add-device form's heading and label.
 *
 * ## What it does not check
 *
 * That a sentence is in the same ORDER, or visible — `kept-visible.a11y.test`
 * is where the sentences that must never be tucked are held to that. And a
 * route's states neither fixture reaches (a ride in progress with a trainer
 * under control, a camera that is on) are not walked here.
 *
 * ⚠️ **Re-recorded by #2859, with #2756's wording the owner approved on
 * 2026-11-18**, on More's populated walk only, one line. The fixture is
 * connected to an instance, and the More menu's Instance line said "Sign in
 * to an instance with this device, to ride with other people." on a
 * connected device, as Settings' card did before #2756. It now says
 * "Connected to your server at https://ride.example as Rider.", as Settings
 * does. The empty walk, with nothing connected, keeps the route's own line.
 * Nothing else is dropped.
 *
 * ⚠️ **Re-recorded by #2013, awaiting the owner's approval of the words**, on
 * the Credits screen's two walks only: nine lines added on each and none
 * dropped. They are the terrain credit under *Map data* (`CreditsView.tsx`
 * §`data-credit="terrain"`): Mapterhorn's own line, the three sources of the
 * terrain archive, and the notices two of them ask for, word for word.
 *
 * ⚠️ **Re-recorded by #3185**, on the route planner's two walks only: four
 * lines added on each and none dropped. They are the summary strip above the
 * map (`RouteBuilderView.tsx` §"The numbers beside the map"): "Distance" and
 * "Climbing" and their two figures.
 *
 * ⚠️ **Re-recorded by #3642, awaiting the owner's approval of the groups'
 * wording**, when Settings became a list of eight groups beside the chosen
 * one. Its record is now the list (`settings empty`) and one record per group
 * (`settings empty/you` and so on), each group read in the detail pane where
 * it is drawn. Every sentence of every section is recorded in the same words,
 * in its group. Eight lines are REWORDED, and the test "every sentence of the
 * one page before #3642" names each: the route's summary, "How this device
 * shows your numbers.", is "Your details, how rides look and sound, and what
 * this device keeps." — on Settings, More and the not-found page's list of
 * routes — and seven card titles are the groups' labels ("You and your bike"
 * is "You"; "The ride" is split into "Ride screen", "Games and world" and
 * "Maps"; "Your words", "Your goals" and "Your documents" are "AI analysis";
 * "Your workout goals" is "Workout goals"; "Connect and keep" is "Server and
 * storage"). The list adds the groups' labels and lines, its heading
 * "Settings groups", and each group its "All settings" back link.
 *
 * ⚠️ **Re-recorded by #3644, awaiting the owner's approval of its wording**,
 * on Settings → Look and sound's two walks only. One line added on each, the
 * Advanced disclosure's summary, "Advanced: how often each announcement is
 * spoken"; one heading REWORDED, "Sounds" to "Ride sounds", and with it its ⓘ's
 * hidden name, "Help with Sounds" to "Help with Ride sounds" — both named in
 * {@link REWORDED_SINCE_3642}; and "Off unless you turn it on, and kept on
 * this device only." moved up, from after the four interval rows to directly
 * under the switch. No sentence is dropped.
 *
 * ⚠️ **Re-recorded by #3645, awaiting the owner's approval of its wording**,
 * on Settings → You and → Games and world, both walks. You adds its last
 * section: "Your thresholds", "Threshold power and threshold heart rate are
 * set on the Analysis screen." and the link "Set your thresholds on
 * Analysis". Games and world merges its two draft sections into one: the
 * heading "Draft on your own" and its ⓘ's name "Help with Draft on your own"
 * are gone, and "On a ride on your own:" leads in that part of the one Draft
 * ⓘ, every one of its six paragraphs kept, in their order; "Show my draft"
 * moves to after them, beside the second switch. Two headings are REWORDED,
 * "Delivery" to "Help in Delivery" and "Lap race" to "Help in a lap race",
 * and their ⓘs' names with them ("Help with Help in Delivery", "Help with
 * Help in a lap race"). The four gone lines are named in
 * {@link REWORDED_SINCE_3642}.
 *
 * ⚠️ **Re-recorded by #3646, awaiting the owner's approval of one line**, on
 * Settings → AI analysis, both walks. The rider-text disclosure's seven
 * sentences are drawn once, after Words to mask and above the goals box, where
 * the goals box and the documents panel each drew them under themselves; the
 * record lists a sentence once, so they move from after "Save goals" to before
 * "Goals and notes", none dropped. The empty walk, which has no server connected, adds
 * "Used by the ride analysis, which runs on a server you connect to." Maps'
 * paragraph is laid out as a list in the same sentences and the same order,
 * so its record does not change.
 *
 * ⚠️ **Re-recorded by #3647, awaiting the owner's approval of the words**, on
 * the game route's populated walk only: one line added and none dropped. The
 * riding position and the wind moved under one *Advanced* row at the end of
 * *Your ride*, with *Preview without a trainer*, so their five lines ("How
 * you are riding", its three options, "Ride in a wind") now come after the
 * lap race's line, and the row's own words are added before them: "Advanced:
 * riding position, wind and a preview with no trainer". The bot paragraph
 * under a race's pace chips moved behind the panel's ⓘ, which neither walk
 * records: `lap-race-chooser.a11y.test.tsx` reads it there.
 *
 * ⚠️ **Re-recorded by #3648, awaiting the owner's approval of the jobs'
 * wording**, when Files became a list of four jobs beside the chosen one. Its
 * record is now the list (`transfer empty`) and one record per job
 * (`transfer empty/import` and so on), each read in the detail pane with what
 * is `hidden` there left out. Every sentence of every section is recorded in
 * the same words, in its job, and "Why this is a file and not a connection"
 * is at the end of the Import job. Two lines are REWORDED, and the test
 * "every sentence of the one page before #3648" names each: the export's
 * heading "Export" is its job's label "Export a ride", and "Record one, or
 * import one above, …" is "Record one, or import one, …". The list adds the
 * jobs' labels and lines and its heading "File jobs", and each job its
 * "All file jobs" back link.
 *
 * ⚠️ **Re-recorded by #3665**, when a workout's card became a name, its length
 * as a reading, one muted line of facts and a labelled profile. On Workouts'
 * populated walk ONE line is split, not lost, and the test "#3665's split
 * line" below names it: the card's "30 min · hardest: 90% of threshold" is
 * now "30 min" (the reading, a line of its own) and "Hardest 90% of
 * threshold". The card adds the threshold rule's "100%", read from inside the
 * drawing's `aria-hidden` wrapper, and the zone key's lines follow the card
 * now, which reorders them. Nothing else moves.
 *
 * ⚠️ **Re-recorded by #4016, awaiting the owner's approval of its wording**,
 * on the Credits screen's two walks only, when each source became one credit
 * with its files and changes under *Details*, and the package lists folded.
 * ONE line is REWORDED, the brand art's credit: "Matthew Cronin — the
 * original, under CC-BY-4.0." is "Brand illustrations by Matthew Cronin — the
 * original, under CC-BY-4.0.", the owner's ruling of 2026-12-08 on #4016.
 * Added: the intro's "Each credit’s details list the files taken from the
 * work and what was changed in them.", "Made with an AI image tool and edited
 * by the project.", the credits' "Modified by this app.", "Partly modified by
 * this app." and "What changed is in the details.", the toggles' "Details",
 * "List the 80 packages" and "List the 50 native libraries". The colour map's
 * modification note and file move after the line they now follow. Nothing is
 * dropped: every file path and modification note still renders, behind its
 * credit's toggle.
 *
 * ⚠️ **Re-recorded by #4013, awaiting the owner's approval of its wording**,
 * on Settings → Look and sound's two walks only, when the menus' music came
 * to play on the Home screen alone. Three lines are REWORDED, named in
 * {@link REWORDED_SINCE_3642}: the Music ⓘ's two sentences and the switch
 * "Play music in the menus", now "Play music on the Home screen". Nothing is
 * added or dropped.
 *
 * ⚠️ **One record added by #4082, awaiting the owner's approval of its
 * wording**: {@link FAULTED_IMPORT_KEY}, the Import job after a GPX imported
 * WITH faults (`transfer/testing.ts` §`faultedGpx`). Its Detail cell says the
 * faults in plain sentences (`import-batch.ts` §`FAULT_SENTENCE`) and keeps
 * the parser's own under a Details toggle, both recorded. No other record
 * changes.
 *
 * ⚠️ **Edited by #5068, awaiting the owner's approval of its wording**, on
 * Files → Export everything on both walks: one line REWORDED, because it had
 * become false. No export holds the rides in Recently deleted or a lap's
 * figures, so it no longer says "a complete copy". And on Export a ride and
 * Export everything the format's "FIT — carries everything stored" is "FIT —
 * keeps the most", for the same reason.
 *
 * #4387: the Credits screen's two walks lose the field life's "Modified by
 * this app" line and its path. The cows and sheep in `field_life.glb` are
 * now modelled by this repository's pipeline, and the screen credits only
 * files of somebody else's. Nothing is reworded or added.
 *
 * ⚠️ **Re-recorded by #3666**, on the selected workout's walk only. Two lines
 * change and none is lost: *Export* and *Delete* say one word each, with the
 * workout's name kept after it in their accessible names, so the reader
 * collects "Export: …" and "Delete: …" where it collected "Export …" and
 * "Delete …". "Shape" and its sentence still render, as the blocks table's
 * summary. Added: the Blocks fact, the profile's scale and minutes, and the
 * blocks table's caption, headers and cells.
 *
 * ⚠️ **Re-recorded by #3671**, on the two walks that draw the workout builder.
 * Nothing is reworded and none is lost: the builder's profile is now drawn
 * before its first block, so its scale and minutes ("50%100%", "min", "0")
 * are collected after "This workout". "No blocks yet." and "Add one below."
 * still render, inside that frame. On the selected workout's walk the same
 * scale and "min" already were, so the reader no longer collects them twice.
 *
 * ⚠️ **Edited by #4542**, one sentence, in both walks that draw the builder:
 * "Add one below." is "Add one above." again, because "This workout", its
 * profile and its block list now follow the form that adds a block. The six
 * sentences from "This workout" to it are collected after that form's, so the
 * record was re-recorded: those twelve lines moved, and nothing else changed.
 *
 * ⚠️ **Edited by #4663**, three lines, on the selected workout's walk: "Ride it",
 * "Export" and "Delete" are each followed by their whole name ("Ride itRide it:
 * …"), as a metric is by its reading. The word on the button is hidden from a
 * screen reader and the name is one hidden string, so no word a rider reads or
 * hears is gone; the collection takes both.
 *
 * ⚠️ **Edited by #4685, awaiting the owner's approval of its wording**, on
 * Settings on both walks: one line REWORDED, because it had become false. Since
 * #4589 a running workout's *Mute sounds* and volume are under its *More* and
 * not on the ride screen. Named in {@link REWORDED_SINCE_3642}.
 *
 * ⚠️ **Edited by #4699, with the wording the owner approved**: the same
 * line on both walks, which said that every ride has the two. A ride with no
 * workout on the Ride screen has neither, and none of these sounds.
 *
 * ⚠️ **Edited by #5059, awaiting the owner's approval of its wording**, on
 * Devices on both walks: one line REWORDED, because it had become false (it said
 * the native apps were planned), and one added, which links both.
 *
 * ⚠️ **Edited by #5046, awaiting the owner's approval of its wording**, on
 * Settings on both walks: You's own line now ends "kit and bicycle", and the
 * walk, which has no store, gains the three lines the bicycle's paint says there.
 *
 * ⚠️ **Edited by #5057, awaiting the owner's approval of its wording**, on Home,
 * Games and the trainer game: the first two say where a pacer and a group ride
 * are, and the game's own line and help name the group. On its chooser the two
 * switches moved above *Ride* with a line under them; what a group ride is
 * ("A line of riders takes turns…", "Nobody is left behind…") is said with the
 * group's settings once its switch is on, and its ⓘ says it before that.
 *
 * ⚠️ **Edited by #5024, awaiting the owner's approval of its wording**: the
 * button to the Routes screen says "a route file" on the trainer game's empty
 * chooser and the two course pickers. It said "a GPX file", and TCX and FIT
 * files have made routes since #4104.
 *
 * ⚠️ **Edited by #5287, its wording approved by the owner on 2027-01-01**, on a
 * ride's page and on Activities with a ride selected: one line added, under
 * *Send to Strava*, for a rider with no privacy zone. Neither walk had that
 * button before, so the shell is now handed a {@link SEND_RIDE}.
 *
 * ⚠️ **Edited by #5305, its wording approved by the owner on 2027-01-01**, on
 * Settings on both walks: one line REWORDED, into two with a third between
 * them, because a browser now downloads part of the realistic world before a
 * ride, for the picture of the rider. Named in {@link REWORDED_SINCE_3642}.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { StoreHarness } from '@onyourleft/store/testing';

import { stubActivity } from '../detail/testing';
import { ALL_ROUTES, hrefForSelection, routeById, type RouteDefinition } from '../shell/routes';
import {
  everySelection,
  goToHash,
  openRoute,
  selectFixtureItem,
  visitEverySelection,
} from '../testing/hierarchy-walk';
import { activateWithKeyboard, queryAll, settle, type Mounted } from '../testing/mount';
import type { SendRidePort } from '../send-ride/send-ride-port';
import { sentencesIn } from '../testing/route-sentences';
import { emptyTransferPort } from '../testing/transfer-port';
import { faultedGpx } from '../transfer/testing';

/** `{ "<route id> <empty|populated>": [sentence, …] }`, in first-seen order. */
type Record_ = Record<string, readonly string[]>;

/**
 * #3043: the record is taken, and read, in one zone, UTC, as CI's runners
 * are. The Operate screen draws its moments in the device's zone and names it
 * (`OperateView.tsx` §`deviceTimeZone`), so a walk on a machine in another
 * zone read "07:00 EST" where the record says "12:00 UTC"; the Instance
 * screen's keys and account notices draw their days in it
 * (`account-change-notices.ts`), so one far enough east, UTC+14, read the
 * next day. Node takes a `TZ` set at run time for `Date` and `Intl` alike.
 * It is stubbed here, hoisted above the imports, because those notices'
 * formatters are built when their module loads and keep the zone they were
 * built in; the stub is undone after the file.
 */
vi.hoisted(() => {
  vi.stubEnv('TZ', 'UTC');
});

const SNAPSHOT = join(dirname(fileURLToPath(import.meta.url)), 'route-sentences.snapshot.json');
/** #3642: Settings' two records as they stood on `main` at `a31498e60`, before the move. */
const BEFORE_3642 = join(
  dirname(fileURLToPath(import.meta.url)),
  'route-sentences.settings-before-3642.json',
);
/** #3648: Files' two records as they stood on `main` at `04bd74f31`, before the move. */
const BEFORE_3648 = join(
  dirname(fileURLToPath(import.meta.url)),
  'route-sentences.transfer-before-3648.json',
);
/** #3650: Instance's two records as they stood on `main` at `6d82eec0c`, before the move. */
const BEFORE_3650 = join(
  dirname(fileURLToPath(import.meta.url)),
  'route-sentences.instance-before-3650.json',
);
const RECORDING = process.env['OYL_RECORD_ROUTE_SENTENCES'] === '1';

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;

/**
 * #2072: the Ride screen says the time of day, so the record is taken, and
 * read, at one fixed local time — `07:05` in any zone, because it is built
 * from local fields. Only `Date` is faked: every timer runs as it does
 * without this.
 */
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 4, 7, 5, 0));
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
  globalThis.location.hash = '';
});

/** #5287: a rider with no privacy zone, and a ride outdoors. Nothing here presses it. */
const SEND_RIDE: SendRidePort = {
  athleteId: stubActivity().athleteId,
  store: {
    getActivity: () => Promise.resolve(stubActivity({ hasPosition: true })),
    getStreamSet: () => Promise.resolve(undefined),
    listLaps: () => Promise.resolve([]),
    listPrivacyZones: () => Promise.resolve([]),
    getTrimKey: () => Promise.resolve(undefined),
    putTrimKey: () => Promise.resolve(),
  },
  save: () => Promise.resolve('cancelled'),
  rideInProgress: () => false,
  openPage: () => undefined,
};

/** Open a route over a fixture, with a store behind the Files screen. */
async function open(route: RouteDefinition, populated: boolean): Promise<Element> {
  const transfer = await emptyTransferPort();
  harness = transfer.harness;
  mounted = await openRoute(route, populated, undefined, {
    transfer: transfer.port,
    sendRide: SEND_RIDE,
  });
  expect(document.querySelector('h1')?.textContent).toBe(route.title);
  const main = document.querySelector('main');
  if (main === null) throw new Error('the shell rendered no main');
  return main;
}

function key(route: RouteDefinition, data: 'empty' | 'populated'): string {
  return `${route.id} ${data}`;
}

function readRecord(): Record_ {
  return JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Record_;
}

/**
 * Every sentence one route says over one fixture — the ONE collection the
 * recorder writes and the reader checks against (#746).
 *
 * ⚠️ **Until #746 they collected differently, and a reviewer who remembers the
 * reader matching a sentence anywhere in the page's text is reading the old
 * file.** The recorder took the list's sentences only; the reader also read the
 * list–detail route with its fixture's item selected (#670) and accepted a
 * sentence found as a SUBSTRING of any block. So a re-record on `main` dropped
 * 121 lines the reader was still holding — every sentence that moved from a
 * list's columns into its selected item — and nothing said so. Both now read
 * the list and, where there is one, the selected item, and keep each distinct
 * sentence once, in first-seen order.
 */
async function sentencesFor(
  route: RouteDefinition,
  data: 'empty' | 'populated',
): Promise<string[]> {
  const main = await open(route, data === 'populated');
  const sentences = sentencesIn(main);
  // #3642, #3648: a route whose list is its own parts — Settings' groups,
  // Files' jobs — has every part walked by `selectionSentences`, each under its
  // own key, so the fixture's one selection is not added here.
  if (everySelection(route, data === 'populated') !== undefined) return sentences;
  // #670: on a list–detail route an item's own sentences — its facts, its
  // actions — render on the SAME route once it is selected, where they used
  // to be columns of the list. The union is what the route renders.
  if (data === 'populated' && (await selectFixtureItem(route))) {
    for (const sentence of sentencesIn(main)) {
      if (!sentences.includes(sentence)) sentences.push(sentence);
    }
  }
  return sentences;
}

/**
 * The key of one part's record — #3642: `settings empty/you`, and #3648:
 * `transfer empty/erase`. The list's own sentences stay under the route's key.
 */
function selectionKey(route: RouteDefinition, data: 'empty' | 'populated', id: string): string {
  return `${key(route, data)}/${id}`;
}

/** Every part key of every route {@link everySelection} walks, both ways. */
function selectionKeys(data: 'empty' | 'populated'): string[] {
  return ALL_ROUTES.flatMap((route) =>
    (everySelection(route, data === 'populated') ?? []).map((id) => selectionKey(route, data, id)),
  );
}

/**
 * Every sentence each part of `route` says, in the detail pane where it is
 * drawn — #3642's Settings groups and #3648's Files jobs. Each became a list
 * of its parts, each a selection of the same route, so "the list plus the
 * selected item" (#670) would record one part: every one is opened in turn
 * instead, over one mount.
 *
 * ⚠️ **What is `hidden` in the pane is not read** (#3648). Files keeps an
 * import and an "export everything" mounted, hidden, once opened, so that a
 * look at another job does not lose them; reading the pane whole would record
 * the Import job's sentences under every job opened after it.
 */
async function selectionSentences(
  route: RouteDefinition,
  data: 'empty' | 'populated',
): Promise<Record<string, string[]>> {
  const record: Record<string, string[]> = {};
  const main = await open(route, data === 'populated');
  await visitEverySelection(
    route,
    (id) => {
      const detail = main.querySelector('[data-oyl-pane="detail"]');
      if (detail === null) throw new Error(`${route.id} → ${id}: no detail pane`);
      const shown = detail.cloneNode(true) as Element;
      for (const hidden of shown.querySelectorAll('[hidden]')) hidden.remove();
      record[selectionKey(route, data, id)] = sentencesIn(shown);
    },
    data === 'populated',
  );
  return record;
}

/** Take the walked shell down, and the store behind Files with it. */
async function unmountWalk(): Promise<void> {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
  globalThis.location.hash = '';
}

/**
 * Run one walk and take it down, whether it read its sentences or threw.
 *
 * ⚠️ #4197: a walk runs in a `beforeAll`. When it throws after the mount, its
 * suite runs no case, so the file's `afterEach` does not run either, and the
 * next suite mounted over the shell left behind: a probe that threw on one
 * route got 21 false "lost sentence" failures on others.
 */
async function walkThenUnmount<T>(walk: () => Promise<T>): Promise<T> {
  try {
    return await walk();
  } finally {
    await unmountWalk();
  }
}

/**
 * One route over one fixture, collected by {@link sentencesFor}: its own
 * record and, on a route whose list is its own parts, each part's (#3642,
 * #3648), in the order the record keeps them.
 */
async function recordRoute(
  route: RouteDefinition,
  data: 'empty' | 'populated',
): Promise<Record<string, string[]>> {
  const record: Record<string, string[]> = {
    [key(route, data)]: await walkThenUnmount(() => sentencesFor(route, data)),
  };
  if (everySelection(route, data === 'populated') !== undefined) {
    Object.assign(record, await walkThenUnmount(() => selectionSentences(route, data)));
  }
  return record;
}

/**
 * #4082: the Import job's record after a file imported with faults. No
 * fixture's walk imports anything, so the report's Detail cell — its plain
 * sentences and the parser's words under the toggle — is on no other record.
 */
const FAULTED_IMPORT_KEY = 'transfer populated/import, a file imported with faults';

/** Import {@link faultedGpx} on the Import job and read its detail pane. */
async function faultedImportSentences(): Promise<string[]> {
  const route = routeById('transfer');
  const main = await open(route, true);
  await goToHash(hrefForSelection(route, 'import'));
  const input = main.querySelector<HTMLInputElement>('#oyl-import-files');
  if (input === null) throw new Error('the Import job drew no file input');
  const file = new File([faultedGpx()], 'faulted.gpx');
  const files: FileList = Object.assign([file], { item: (index: number) => [file][index] ?? null });
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  const start = queryAll<HTMLButtonElement>(main, 'button').find(
    (button) => button.textContent === 'Import 1 file',
  );
  if (start === undefined) throw new Error('no “Import 1 file” button');
  await activateWithKeyboard(start);
  const status = (): string => main.querySelector('[role="status"]')?.textContent ?? '';
  for (let turn = 0; turn < 200 && !status().includes('Finished'); turn += 1) await settle();
  if (!status().includes('Finished')) throw new Error('the faulted import never finished');
  const detail = main.querySelector('[data-oyl-pane="detail"]');
  if (detail === null) throw new Error('transfer → import: no detail pane');
  const shown = detail.cloneNode(true) as Element;
  for (const hidden of shown.querySelectorAll('[hidden]')) hidden.remove();
  return sentencesIn(shown);
}

describe('#666 — every sentence a route rendered on main still renders on it', () => {
  const now: Record<string, string[]> = {};
  const record: Record_ = RECORDING ? {} : readRecord();

  /*
   * #4197: each walk is done once, by whichever hook asks for it first. A
   * route's own suite asks for its walk, and so does each case below that
   * reads a route outside its suite — so a run filtered with `-t` to one of
   * those cases, which skips the route suites and their hooks, still fills
   * `now` rather than failing on an empty one. In a whole-file run the route
   * suites ask first and the later hooks find the walk done.
   */
  const walks = new Map<string, Promise<void>>();

  function walkOnce(id: string, walk: () => Promise<Record<string, string[]>>): Promise<void> {
    let pending = walks.get(id);
    if (pending === undefined) {
      pending = walk().then((sentences) => {
        Object.assign(now, sentences);
      });
      walks.set(id, pending);
    }
    return pending;
  }

  function walkRoute(route: RouteDefinition, data: 'empty' | 'populated'): Promise<void> {
    return walkOnce(key(route, data), () => recordRoute(route, data));
  }

  function walkFaultedImport(): Promise<void> {
    return walkOnce(FAULTED_IMPORT_KEY, async () => ({
      [FAULTED_IMPORT_KEY]: await walkThenUnmount(faultedImportSentences),
    }));
  }

  /** A hook per route and fixture (#3636's budget each), then the faulted import's. */
  function walkEveryRouteBeforeAll(): void {
    for (const data of ['empty', 'populated'] as const) {
      for (const route of ALL_ROUTES) beforeAll(() => walkRoute(route, data));
    }
    beforeAll(walkFaultedImport);
  }

  /*
   * #3636: one hook per route and fixture, each walking only its own. One
   * hook used to walk every route, about 9 s alone, and under a loaded
   * parallel run it passed its 10 s and failed with every case skipped. Each
   * route has a hook's budget to itself now, and no budget is raised.
   * #3709: the recorder walks in these same hooks, so a re-take has the
   * budget the ordinary run has. They run in the record's own order, empty
   * first, so a re-take writes the keys in the order the file holds them.
   */
  for (const data of ['empty', 'populated'] as const) {
    for (const route of ALL_ROUTES) {
      describe(`${route.id}, ${data}`, () => {
        beforeAll(() => walkRoute(route, data));

        if (RECORDING) {
          // A suite with no case runs no hook, so the walk needs one here.
          it(`walks ${route.id}, ${data}`, () => {
            expect(now[key(route, data)]).toBeDefined();
          });
          return;
        }

        it(`${route.id} (${route.path}), ${data}`, () => {
          const rendered = new Set(now[key(route, data)]);
          const lost = (record[key(route, data)] ?? []).filter(
            (sentence) => !rendered.has(sentence),
          );
          expect(
            lost,
            `sentences ${route.id} rendered on main and no longer does: ${JSON.stringify(lost)}`,
          ).toEqual([]);
        });

        // #3642, #3648: each Settings group and each Files job, held to its
        // own record as a route is.
        for (const id of everySelection(route, data === 'populated') ?? []) {
          const part = selectionKey(route, data, id);
          it(`${part.replace(` ${data}/`, ' → ')}, ${data}`, () => {
            const rendered = new Set(now[part]);
            const lost = (record[part] ?? []).filter((sentence) => !rendered.has(sentence));
            expect(lost, `sentences ${part} no longer renders`).toEqual([]);
          });
        }
      });
    }
  }

  // #4082: the Import job after a file imported with faults, walked in its
  // own hook as a route is (#3636).
  describe('transfer → import, a file imported with faults, populated', () => {
    beforeAll(walkFaultedImport);

    if (RECORDING) {
      it('walks the faulted import', () => {
        expect(now[FAULTED_IMPORT_KEY]).toBeDefined();
      });
      return;
    }

    it('transfer → import, a file imported with faults, populated', () => {
      const rendered = new Set(now[FAULTED_IMPORT_KEY]);
      const lost = (record[FAULTED_IMPORT_KEY] ?? []).filter((sentence) => !rendered.has(sentence));
      expect(lost, 'sentences the faulted import no longer renders').toEqual([]);
    });
  });

  if (RECORDING) {
    describe('the whole record', () => {
      walkEveryRouteBeforeAll();
      it('records every route’s sentences', () => {
        writeFileSync(SNAPSHOT, `${JSON.stringify(now, null, 2)}\n`);
      });
    });
    return;
  }

  it('the record covers every route in the table, both ways, and holds sentences', () => {
    // #142: a route added to the table after the record was taken is not
    // silently unchecked — it has to be recorded.
    const expected = [
      ...ALL_ROUTES.flatMap((route) => [key(route, 'empty'), key(route, 'populated')]),
      // #3642, #3648: and every Settings group and every Files job, both ways.
      ...selectionKeys('empty'),
      ...selectionKeys('populated'),
      // #4082: and the Import job after a file imported with faults.
      FAULTED_IMPORT_KEY,
    ];
    expect(Object.keys(record).sort()).toEqual([...expected].sort());
    const total = Object.values(record).reduce((sum, sentences) => sum + sentences.length, 0);
    expect(total, 'the record is empty, so this file checks nothing').toBeGreaterThan(200);
  });

  /** Every sentence `route` renders now, in its list or in any of its parts. */
  function renderedAnywhere(route: RouteDefinition, data: 'empty' | 'populated'): Set<string> {
    return new Set([
      ...(now[key(route, data)] ?? []),
      ...(everySelection(route, data === 'populated') ?? []).flatMap(
        (id) => now[selectionKey(route, data, id)] ?? [],
      ),
    ]);
  }

  /*
   * #3648's move, held for good, written before the move: every sentence Files
   * rendered as one page of sections on `main` at `04bd74f31` —
   * `route-sentences.transfer-before-3648.json`, that commit's two records
   * copied unchanged — renders on Files now, in its list or in some job.
   *
   * The only exceptions are the two lines #3648 reworded, named here: the
   * export's heading, "Export", is its job's label "Export a ride" (the
   * button beside a ride still says "Export", but a device with no ride has
   * none); and the export job's "import one above", which was false once
   * Import was a job of its own beside it rather than a section above it.
   * And two #5068 reworded since: no export is a complete copy, FIT or not.
   */
  const REWORDED_BY_3648: Readonly<Record<string, string>> = {
    Export: 'Export a ride',
    'Record one, or import one above, and it can be exported from here.':
      'Record one, or import one, and it can be exported from here.',
    'That is what makes it a complete copy, and it is why it deserves the same care as the rides themselves.':
      'That is why it deserves the same care as the rides themselves.',
    'FIT — carries everything stored': 'FIT — keeps the most',
    // #5205: a route is made from the other two types as well.
    'A course you plan to ride is a route, and the Trainer game rides routes — every GPX you choose here can be made into one below, without finding the file again.':
      'A course you plan to ride is a route, and the Trainer game rides routes — every GPX, TCX or FIT file you choose here that has a GPS track can be made into one below, without finding the file again.',
  };

  for (const data of ['empty', 'populated'] as const) {
    describe(`transfer, ${data}, before #3648`, () => {
      beforeAll(() => walkRoute(routeById('transfer'), data));
      it(`transfer, ${data}: every sentence of the one page before #3648 renders in the list or a job`, () => {
        const route = routeById('transfer');
        const before = (
          JSON.parse(readFileSync(BEFORE_3648, 'utf8')) as Record<string, readonly string[]>
        )[key(route, data)];
        expect(before?.length, 'the record before #3648 is empty').toBeGreaterThan(70);
        const rendered = renderedAnywhere(route, data);
        const lost = (before ?? []).filter(
          (sentence) => !rendered.has(sentence) && !(sentence in REWORDED_BY_3648),
        );
        expect(lost, 'sentences Files rendered before #3648 and no longer does').toEqual([]);
        for (const [old, reworded] of Object.entries(REWORDED_BY_3648)) {
          expect(rendered.has(old), `“${old}” still renders, so it is not reworded`).toBe(false);
          expect(rendered.has(reworded), `“${reworded}” does not render`).toBe(true);
        }
      });
    });
  }

  /*
   * #3650's move, held for good, written before the move: every sentence the
   * Instance screen rendered as one page on `main` at `6d82eec0c` —
   * `route-sentences.instance-before-3650.json`, that commit's two records
   * copied unchanged but for #903's one rewording on `main` since (the
   * Discord id sentence, as `route-sentences.snapshot.json` took it) —
   * renders on Instance now: in the list, in some section, or in what the
   * server receives under them. #3650 reworded nothing.
   */
  for (const data of ['empty', 'populated'] as const) {
    it(`instance, ${data}: every sentence of the one page before #3650 renders in the list or a section`, () => {
      const route = routeById('instance');
      const before = (
        JSON.parse(readFileSync(BEFORE_3650, 'utf8')) as Record<string, readonly string[]>
      )[key(route, data)];
      expect(before?.length, 'the record before #3650 is empty').toBeGreaterThan(40);
      const rendered = renderedAnywhere(route, data);
      const lost = (before ?? []).filter((sentence) => !rendered.has(sentence));
      expect(lost, 'sentences Instance rendered before #3650 and no longer does').toEqual([]);
    });
  }

  /*
   * #3642's move, held for good: every sentence Settings rendered as one page
   * of cards on `main` at `a31498e60` — `route-sentences.settings-before-3642.json`,
   * that commit's two records copied unchanged — renders on Settings now, in
   * its list or in some group. Written before the move, and kept.
   *
   * The only exceptions are the words #3642 reworded, named one by one: the
   * route's summary and six of the eight cards' titles, which are the groups'
   * labels now. "Look and sound" is a group's label in the same words, and
   * "Your workout goals" is "Workout goals", the words of its section's own
   * heading.
   */
  const REWORDED_BY_3642: Readonly<Record<string, string>> = {
    'How this device shows your numbers.':
      'Your details, how rides look and sound, and what this device keeps.',
    'You and your bike': 'You',
    'The ride': 'Ride screen, Games and world, Maps',
    'Your words': 'AI analysis',
    'Your goals': 'AI analysis',
    'Your documents': 'AI analysis',
    'Your workout goals': 'Workout goals',
    'Connect and keep': 'Server and storage',
  };

  /** Words reworded on Settings after #3642, each by the issue named beside it. */
  const REWORDED_SINCE_3642: Readonly<Record<string, string>> = {
    // #3644: so the ride's sounds are not read as the menus'.
    Sounds: 'Ride sounds',
    'Help with Sounds': 'Help with Ride sounds',
    // #3645: one Draft section, its second part led in where its heading was.
    'Draft on your own': 'On a ride on your own:',
    'Help with Draft on your own': 'Help with Draft',
    // #3645: the two assist sections named as help.
    Delivery: 'Help in Delivery',
    'Help with Delivery': 'Help with Help in Delivery',
    'Lap race': 'Help in a lap race',
    'Help with Lap race': 'Help with Help in a lap race',
    // #3663: the ride's sounds' ⓘ says each sound is switched on its own;
    // #3765: and since the tone moved to Advanced, where each switch is.
    'Short sounds during a ride, as well as anything your screen reader says: a steady tone during a workout that rises when your power is over the target and falls when it is under, two rising notes when a workout block changes, and one low note as each distance-to-go mark passes in the game.':
      'Three sounds during a ride, as well as anything your screen reader says.',
    // #4013: the music plays on the Home screen only (owner ruling 2026-12-08).
    'A music loop in the menus, from your first press.':
      'A music loop on the Home screen, from your first press there.',
    'It never plays during a ride, and Mute all sound at the top of every menu screen silences it with every other sound.':
      'It fades out when you leave Home and never plays during a ride, and Mute all sound at the top of every menu screen silences it with every other sound.',
    'Play music in the menus': 'Play music on the Home screen',
    // #4685: with a workout running the two are under its *More* (#4589).
    // #4699: and a ride with no workout on the Ride screen has neither.
    'Off unless you turn it on; while riding, a Mute sounds button and a volume slider are on the ride screen.':
      'Off unless you turn it on; Mute sounds and the volume are in the trainer game, and under a workout’s More.',
    // #5269: on a phone the gradient is beside the map, not on it (#5027).
    'The compact route panel is a small map with the gradient on it, in place of the height profile and the map.':
      'The compact route panel is a small map and the gradient, in place of the height profile and the map.',
    'Compact: a small map with the gradient on it': 'Compact: a small map and the gradient',
    // #5305: part of it is downloaded for the picture of the rider, before a ride.
    'In a browser the realistic world is downloaded when a ride starts — about 33 MB — and is not kept on this device for use offline.':
      'In a browser the realistic world is downloaded when a ride starts — about 33 MB.',
  };
  const REWORDED: Readonly<Record<string, string>> = {
    ...REWORDED_BY_3642,
    ...REWORDED_SINCE_3642,
  };

  for (const data of ['empty', 'populated'] as const) {
    describe(`settings, ${data}, before #3642`, () => {
      beforeAll(() => walkRoute(routeById('settings'), data));
      it(`settings, ${data}: every sentence of the one page before #3642 renders in the list or a group`, () => {
        const before = (
          JSON.parse(readFileSync(BEFORE_3642, 'utf8')) as Record<string, readonly string[]>
        )[key(routeById('settings'), data)];
        expect(before?.length, 'the record before #3642 is empty').toBeGreaterThan(300);
        const rendered = renderedAnywhere(routeById('settings'), data);
        const lost = (before ?? []).filter(
          (sentence) => !rendered.has(sentence) && !(sentence in REWORDED),
        );
        expect(lost, 'sentences Settings rendered before #3642 and no longer does').toEqual([]);
        // Each rewording names a line that really is gone, or it excuses nothing.
        for (const old of Object.keys(REWORDED)) {
          expect(rendered.has(old), `“${old}” still renders, so it is not reworded`).toBe(false);
        }
      });
    });
  }

  /*
   * #3665: the one line the Workouts card split, held for good — the old
   * line is gone and each of its two parts renders on the same walk.
   */
  describe('workouts, populated, #3665', () => {
    beforeAll(() => walkRoute(routeById('workouts'), 'populated'));
    it('#3665’s split line: the card’s length and hardest share render as two lines', () => {
      const rendered = new Set(now[key(routeById('workouts'), 'populated')]);
      expect(rendered.has('30 min · hardest: 90% of threshold')).toBe(false);
      expect(rendered.has('30 min')).toBe(true);
      expect(rendered.has('Hardest 90% of threshold')).toBe(true);
    });
  });

  // #746: the recorder and the reader are one collection, so a re-record
  // on this tree writes exactly the committed file. A sentence ADDED to a
  // route is red here until the record is taken again — which is the point:
  // a record that lags the screens stops protecting what they gained, and a
  // re-record that would quietly drop a line is seen in the same diff.
  describe('the whole record', () => {
    walkEveryRouteBeforeAll();
    it('is exactly what the recorder would write on this tree', () => {
      expect(now).toEqual(record);
    });
  });
});

describe('#4197 — a walk that throws after the mount', () => {
  it('takes the shell and the store down, so the next walk mounts on nothing', async () => {
    const thrown = new Error('a walk that failed after the mount');
    await expect(
      walkThenUnmount(async () => {
        await open(routeById('transfer'), true);
        expect(document.querySelector('main')).not.toBeNull();
        throw thrown;
      }),
    ).rejects.toBe(thrown);
    expect(mounted).toBeUndefined();
    expect(harness).toBeUndefined();
    expect(document.querySelector('main')).toBeNull();
  });
});
