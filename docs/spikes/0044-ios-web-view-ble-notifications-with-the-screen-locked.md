# Spike 0044: does JavaScript in the iOS web view keep receiving BLE notifications for two hours with the screen locked?

- **Date written**: **2026-11-29.** §2 (the tolerance and the kill criterion) and §3 (the protocol)
  were written that day, **before any 2-hour run**, and recorded in commit
  `e0c933d4127d3b83a94484dbe878eea2f00905a8` (#1753's second criterion). §5 holds the one run of
  2026-11-30, and §6.1 the recommendation that §6's mapping gives for it. §2 is unchanged since that
  commit. A change to §2 after a run has been made is a second write-up, not an edit
- **Issue**: [#1753](https://github.com/openzigs/onyourleft/issues/1753), spike S1 of the iOS epic
  [#15](https://github.com/openzigs/onyourleft/issues/15). The owner rules on D-7 and D-9 on #15;
  [#1754](https://github.com/openzigs/onyourleft/issues/1754) records the measurement
- **The measurement it serves**: [ADR 0018](../adr/0018-native-client-platform.md) D-4, which is
  #15's second criterion, word for word: *"A 2-hour ride recorded with the app backgrounded and the
  screen off produces a sample count within a stated tolerance of a simultaneous foreground
  recording."*
- **Number**: **0044.** `docs/spikes/` on `origin/main` `6aec5e416` holds files up to 0043, and no
  open pull request adds a file under `docs/spikes/` on 2026-11-29, so this takes the next free
  number (`SPIKE001`). The issue's *0027* and its revision block's *0043* were both taken by the
  time this was written
- **Read against**: `main` at `6aec5e416`. Module names below are that commit's
- **The measurement build**: the branch
  [`spike/issue-1753-s1-probe`](https://github.com/openzigs/onyourleft/tree/spike/issue-1753-s1-probe)
  at commit `72d0de23f8505f5572a695f8eb01a6515951ff05`, which is `6aec5e416` plus the probe of §3.2,
  as pre-registered. **The 2-hour V1 run of 2026-11-30 used `df968f403`**, which is `72d0de23f`
  plus one fix to the read-back (§5). **It is never merged** (the issue's Component line)
- **Status of this document**: a **spike write-up**. It records the protocol pre-registered on
  2026-11-29, the measurement of 2026-11-30 (§5) and the recommendation §6's mapping gives for it
  (§6.1), and it decides nothing (`docs/agents/conventions.md` §7). Every decision is the owner's, on
  #15

> ## ⚠️ What this spike found, in one paragraph
>
> **V1 passed with Low Power Mode off.** On 2026-11-30 a test iPad on iPadOS 18, locked and
> unplugged for 7,296 s, delivered 99.9 % of a chest strap's nominal heart-rate notifications to
> JavaScript through `@capacitor-community/bluetooth-le`, with no gap over 2.2 s, trainer data
> complete and no page reload (§5). The Low Power Mode on run and the Android reference were
> **skipped by owner decision** the same day (§5.3), so T1 was judged on notification count, not on
> present slots against a reference. §6.1 applies §6's mapping: **keep the plugin (D-7), D-9 = 17**.
> The attempt of 2026-11-29 (§1) was inconclusive because the recorder auto-paused a
> heart-rate-only ride, which the measurement build of §3.2 turned off.

### What this write-up leaves out, on purpose

**No device model, no exact OS build, no account and no place.** The device is named at the level
#1753's revision block names it: *a test iPad on iPadOS 18*. §5's tables carry the major OS version
(which is what D-9 turns on) and Low Power Mode, and leave the model and build for the owner to
hold. No coordinate leaves the probe: it logs heart-rate payloads and lifecycle events, and §3.4's
read-back returns counts, instants and gap lengths, never a sensor value.

---

## 1. The attempt of 2026-11-29, and what it changed

Recorded on #1753 by the owner the same day. A chest heart-rate strap was paired to a debug build of
0.9.0 on the test iPad, a Ride-page recording was started, and the iPad was unplugged and locked for
about 13 minutes.

| What was seen | What it means for the protocol |
|---|---|
| The saved ride held heart rate for **its first 11 seconds only** | The recorder auto-pauses when nothing reports movement (`apps/web/src/recording/recorder.ts` §`autoPauseOption`, defaulting to speed-or-cadence movement), and a heart-rate strap reports none. **A paused recording drops readings by design**, so the stream could not tell a suspended web view from a paused ride. §3.2 item 3 turns auto-pause off in the measurement build |
| On unlock a live reading showed at once | Suggestive, not proof: iOS may have reconnected on resume. **Not a row** (#1753: *"It seemed to work" is not a row*) |
| A sports watch's heart-rate broadcast was too patchy to use **even unlocked** | The sensor is a **chest strap** (§3.1) |

The attempt is not one of §5's runs. It was made before §2 existed, and §2's point is that nothing
measured before the line was drawn can count.

## 2. What is measured, the tolerance and the kill criterion

### 2.1 The quantity

**One sample is one present heart-rate slot in the saved ride's stream set**, read back after the
ride through `ActivityStore.getStreamSet` (`packages/store/src/activity-store.ts`), the read the
ride detail page uses. The stream is a 1 Hz grid indexed on wall time
(`packages/domain/src/recording/session.ts` §*The grid is indexed on wall time*), and a slot holds a
heart rate only if a notification reached JavaScript, was decoded, was merged by the recording
session and was checkpointed to IndexedDB by the recorder. That is #1753's fourth criterion: **the
count is what reached IndexedDB through the app's own recording store**, not a counter in memory.

Two properties of `main` make this the right quantity and are why a notification counter is not
enough on its own:

- **A notification is stamped in JavaScript, at arrival.** `apps/mobile/src/ble/transport.ts` reads
  `now()` once per notification, at second resolution, in the plugin's callback. If iOS queues
  notifications while the web view is suspended and delivers them on resume, they arrive stamped
  with the resume second and fill one slot, not the minutes they were measured in. The ride lost
  those minutes, and the slot count says so; a count of callbacks would not.
- **A gap is absent, never zero** (`packages/store/src/recording.ts` §*A gap is still
  `undefined`*), so a missing slot cannot be mistaken for a reading.

**N_ios** is the present-slot count on the iPad over the locked window `[T_lock, T_unlock)`, and
**N_ref** is the same count on the reference recording (§3.1) over the same wall-clock window. Both
are read with `__s1.recorded(T_lock, T_unlock)` (§3.4). `T_lock` and `T_unlock` are the probe's own
`visibility hidden` and `visibility visible` rows on the iPad (§3.4); if either row is missing,
the owner's noted clock times are used and the row says so.

The probe's notification log (§3.2) is **diagnostic**: it says where the losses fall, whether JS
was running at all, and whether the page reloaded. It does not decide a run.

### 2.2 The tolerance

A run **passes** when all three hold:

| | Condition | Why this line |
|---|---|---|
| **T1** | **N_ios ≥ 0.98 × N_ref** over the locked window. On a 2-hour run, at most about 144 slots of 7,200 | The reference absorbs the strap's own drops, so what is left is the iOS link and the JS path. 2% of a ride is under three minutes of heart rate, scattered; on a steady ride that moves an average heart rate by well under 1 bpm. A web view that is suspended for good loses far more than 2% within minutes, so the line separates the two outcomes the spike is asking about by a wide margin either way |
| **T2** | **No run of more than 10 consecutive missing slots on the iPad** unless the reference is also missing at least half of that same run | T1 alone passes a single 140-second suspension, and a suspension that resumes is the failure shape: *"it lost the last hour"* in small. 10 s is ten missed notifications in a row at a strap's 1 Hz, which a link that is merely noisy rarely produces, while a suspension of any length worth recording exceeds it. The reference clause keeps a strap that dropped for both receivers from failing the iPad |
| **T3** | **No `boot` row inside the locked window** (§3.4) | A `boot` is the page starting again, which in a locked run is the WebContent process killed and reloaded. A kill fails the run **whatever the count**: the recorder would have to recover the ride, which is #1766's path and not this one |

**Close to the line.** A run with N_ios / N_ref between 0.97 and 0.99 is run **once more** under the
same condition, and the **lower** of the two is the result. No other run is repeated.

### 2.3 The kill criterion

**For one run.** A run fails at the first of T1, T2 or T3 that fails. **A 20-minute locked pre-run
comes before each 2-hour run** (§3.3). If the pre-run already shows N_ios < 0.5 × N_ref, or a
`boot`, the 2-hour run for that variant and condition is **not made**: the row in §5 records the
pre-run, marked *pre-run, 20 min*, as a fail. A pre-run that passes is **never** a pass; only the
2-hour run is.

**For a variant.** A variant **passes** when its 2-hour run passes with Low Power Mode **off and
on**. A pass with it off and a fail with it on is recorded as a **conditional pass**, and §6 names it
for the owner rather than deciding it.

**For Capacitor on iOS** (ADR 0018 D-4). The decision tree of #1753, as it applies to this device:

1. **V1 passes** → §6 recommends keeping Capacitor, with D-9 = 17. V2 and V4 are not needed for the
   decision.
2. **V1 fails** → V3 is the next branch, and on this device it **cannot be measured** (§4). V4 is
   run.
3. **V4 passes** → §6 recommends Capacitor plus a native buffer, D-7 = a custom component.
4. **V1 and V4 both fail** → **the kill criterion is met for this device**: ADR 0018 D-4 applies and
   the reversal to React Native is considered as a different epic, with V3 still unmeasured. §6 says
   so, and says that a V3 run on an iPhone on iOS 26 is the one branch left open.

V2 never enters this list. It is measured, if at all, for information (§4).

## 3. The protocol

### 3.1 Devices and the reference

- **The device under test**: the owner's test iPad on iPadOS 18, **unplugged** for every locked run.
- **The sensor**: a **chest** heart-rate strap that accepts **two** BLE connections at once. §3.3
  step 1 checks this; if the strap takes one, the run cannot be made and the row says so.
- **The reference**: a **simultaneous foreground recording** of the same strap (ADR 0018 D-4's own
  words), on an Android device running the same measurement build in the Android shell, **plugged
  in, screen kept on, app in front**, recording from the same Ride page.
- **Not taken**: the revision block's suggested Pixel as a peripheral that numbers its own
  notifications. It needs a peripheral app nobody in this project has written or chosen, and the
  foreground recording is the reference ADR 0018 D-4 names. A numbered peripheral would sharpen T2
  and is the first thing to add if a run's gaps cannot be told apart from the strap's own.
- **Clocks**: automatic date and time on both devices, so the two windows are the same wall-clock
  interval to within a second or two, which T1 and T2 cannot see.

### 3.2 The measurement build

`spike/issue-1753-s1-probe` at `72d0de23f`: `main` at `6aec5e416` plus four changes, each marked
`Spike S1 (#1753), THROWAWAY` in the source.

1. **`apps/web/src/spike-s1/probe.ts`**: one IndexedDB row per event, **each in its own
   transaction**, in a database of its own (`oyl-s1-probe`). A row exists only if JavaScript ran
   and the write committed. Rows: `boot` (the page started), `notify` (a GATT notification reached
   JS, with its characteristic and payload bytes), `tick` (a 1-second `setInterval`, so a gap in
   notifications can be told from a gap in JS running at all), and the lifecycle events
   `visibility`, `pagehide`, `pageshow`, `freeze` and `resume`.
2. **`apps/mobile/src/ble/transport.ts`**: the plugin's notification callback calls the probe's
   hook before any decoding.
3. **`apps/web/src/ride/controller.ts`**: `createRecorder` is passed `autoPause: null`, so a
   heart-rate-only ride records the locked hours (§1).
4. **`apps/web/src/main.tsx`**: installs the probe at start-up.

**`summarise.ts` and `recorded.ts`** hold the read-back as pure functions, and
`summarise.test.ts` covers them. Six mutations were run against those tests on 2026-11-29, and each
went red: a gap test of `>=` for `>`; dropping the end-of-ride close of a missing run; dropping the
window's lower bound; dropping the `boot` rows; one bucket for every notification; dropping the
window filter. The web client built and both packages typechecked on that branch. **The probe has
not run on a device.**

V2 and V4 need native code that the measurement build does not have yet (§4).

### 3.3 Order of work, per session

0. **S2's start-up and storage rows 1–4 first** ([#1760](https://github.com/openzigs/onyourleft/issues/1760)),
   on this same build: the count is read from the recording store, so the store must be shown to
   work under `capacitor://localhost` before the count can be trusted.
1. **Bench check, 10 minutes, unlocked.** Both devices pair the strap and show a live heart rate at
   the same time. On the iPad, `await __s1.summary()` shows `notify` and `tick` rows. Record a
   2-minute ride, save it, and check that `await __s1.recorded()` gives about 120 present slots. A
   bench check that fails stops the session: the build, not iOS, is what is broken.
2. **V1, Low Power Mode off**: the 20-minute locked pre-run, then, if it does not trip §2.3, the
   2-hour locked run.
3. **V1, Low Power Mode on**: the same.
4. **The two iPad cases of the revision block, V1, Low Power Mode off, 30 minutes each, screen on**:
   (a) another app full screen; (b) the app in Split View or Slide Over beside another app. Judged
   against §2.2 over their own window. They are 30 minutes and not 2 hours because they ask whether
   a different state behaves differently, and the sources the issue cites say a suspension comes
   *"shortly after"* the app leaves the screen; **a 30-minute pass here is not a 2-hour result**.
5. **Only if V1 fails**: V4, once it is built (§4), Low Power Mode off and on.

Every locked run, on both devices: start recording on both; lock the iPad with the side button;
leave it untouched for the run's length; unlock; wait five seconds; stop and save both recordings;
then read back (§3.4) before anything else is recorded.

### 3.4 Reading back

- **iPad**: a Mac's Safari, Develop menu, the iPad, the app's page; in its console,
  `await __s1.summary()` for the whole log, then the `visibility` rows give `T_lock` and `T_unlock`
  in milliseconds, then `JSON.stringify(await __s1.recorded(T_lock, T_unlock))` and
  `JSON.stringify(await __s1.summary(T_lock, T_unlock))`.
- **Android reference**: `apps/mobile/tools/webview-probe.mjs`, as its own header describes, with
  `'(async () => await __s1.recorded(T_LOCK, T_UNLOCK))()'` using the iPad's two instants.
- **What is pasted into §5**: `present`, `slots` and `missingRuns` from each `recorded`, and
  `notifies`, `ticks`, `boots`, `notifyGaps`, `tickGaps` and `perTenMinutes` from the iPad's
  `summary`. None of them is a sensor value.

`recorded` reads the **newest** saved ride of the local athlete. A run is read back before the next
ride is recorded, for that reason.

## 4. The four variants, and which this device can run

| | Variant | On this device | Built in §3.2 |
|---|---|---|---|
| **V1** | `bluetooth-central` alone, JS fed through the plugin's `notifyListeners` | **Runnable.** `main`'s `Info.plist` already carries `UIBackgroundModes` = `bluetooth-central` alone (#1756) | **Yes**: V1 is `main` plus the probe |
| **V2** | V1 plus a `CLBackgroundActivitySession` (iOS 17+) held for the ride | Runnable on iPadOS 18. **For information only**: D-10 rules indoor first, and holding a location session to keep an indoor ride alive is what App Review guideline 2.5.4 rejects | **No.** Needs a Swift session holder, the location usage strings and a location background mode. Not built: it cannot be release 1's mechanism and no branch of §2.3 waits on it |
| **V3** | V1 plus an `HKWorkoutSession` on the iPhone (iOS 26+) | **Not runnable.** The device is an iPad on iPadOS 18 and is unlikely to run iPadOS 26 (the revision block). **Recorded as not measured, not as failed** | No |
| **V4** | A native sample buffer: Swift appends each characteristic value with a timestamp to a file, and JS drains it on resume through the unchanged parsers | Runnable | **No.** Needs Swift beside the BLE plugin. Built only if V1 fails, because no branch of §2.3 needs it otherwise |

## 5. Results

**One run was made: the 2-hour V1 run of 2026-11-30 (§5 row 2), with Low Power Mode off**, read
back by the maintainer with the owner present and posted on #3530 the same day, with a correction
to the read-back the same day. The owner's ruling and the comments on #3530 call it **"run 1"**;
this file calls it *the 2-hour V1 run of 2026-11-30 (§5 row 2)* throughout. The owner then ruled that it is
enough to close S1 (§5.3). Every other row says why it holds no number. A row reading *"seemed to
work"* is not filled.

**Versions, for every run**: the build commit (`72d0de23f`, or the V4 build's), Capacitor
`@capacitor/ios` 8.5.3 and `@capacitor/core` 8.5.3, `@capacitor-community/bluetooth-le` 8.3.0 (all
from `apps/mobile/package.json` at `6aec5e416`), the iPadOS major version, and how the build was
signed (a free or a paid account).

**Versions, as run (the 2-hour V1 run of 2026-11-30, §5 row 2)**: the build was `spike/issue-1753-s1-probe` at **`df968f403`**, a Debug
build. That is `72d0de23f` plus one fix to the read-back (it scans gaps to the window's end), which
changes no probe row and nothing on the recording path. Capacitor `@capacitor/ios` 8.5.3 and
`@capacitor/core` 8.5.3, `@capacitor-community/bluetooth-le` 8.3.0, the same in
`apps/mobile/package.json` and `pnpm-lock.yaml` at `df968f403`. The device: a test iPad on
**iPadOS 18**. The signing account was **not recorded** in the results.

| Run | Variant | Low Power Mode | Length | N_ios | N_ref | N_ios / N_ref | Longest iPad-only missing run | `boot` in window | WebContent kill or iOS 26.x suspend/freeze seen | Gap pattern (`perTenMinutes`, `notifyGaps`, `tickGaps`) | T1 / T2 / T3 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | V1 | off | pre-run, 20 min | **not made as a separate run**: the session went straight to the locked run, after the probe logged 60 of 60 heart-rate notifications in the minute before the lock | | | | | | | |
| 2 | V1 | off | 2 h: **7,296 s locked**, in two windows (5,339 s, a 5 s unlock, 1,957 s) | **7,288 heart-rate notifications** in the locked windows (5,333 + 1,955). **Present slots in the locked windows: 6,659 of 7,294 (91.3 %)**. Whole ride: 6,811 of 8,303 | **no reference** (deviation below); nominal 1 Hz over wall-clock time = 7,296 | **99.9 %** by notifications | **2.2 s** longest heart-rate notification gap (locked 1); 1.6 s in locked 2. Missing slots while locked: 633 runs of 1 s and one of 2 s, none longer | **none**: one `boot` in the whole log, at start-up | **none** | No gap over 3 s in heart rate, trainer (2AD2) notifications or ticks across the run. Ticks throttled to about 0.5 Hz while hidden (2,670 in locked 1, 979 in locked 2); BLE callbacks were not throttled. Table below | **T1 pass** on notification count, a sound stand-in here (below); T1 by slots not measurable as defined. **T2 pass. T3 pass** |
| 3 | V1 | on | pre-run, 20 min | **not measured — skipped by owner decision 2026-11-30** | | | | | | | |
| 4 | V1 | on | 2 h | **not measured — skipped by owner decision 2026-11-30** | | | | | | | |
| 5 | V1, case (a), another app full screen | off | 30 min | **not measured**: the owner ruled the 2-hour V1 run of 2026-11-30 enough to close S1 (§5.3) | | | | | | | |
| 6 | V1, case (b), Split View or Slide Over | off | 30 min | **not measured**: the owner ruled the 2-hour V1 run of 2026-11-30 enough to close S1 (§5.3) | | | | | | | |
| — | Android reference (§3.1) | — | — | **not measured — skipped by owner decision 2026-11-30** | | | | | | | |
| — | V2 | — | — | not built (§4) | | | | | | | |
| — | V3 | — | — | **not measured**: not runnable on this device (§4) | | | | | | | |
| — | V4 | off, on | — | not built and not run: built only if V1 fails (§2.3), and V1 did not fail | | | | | | | |

#### The 2-hour V1 run of 2026-11-30: setup and deviation

A chest heart-rate strap and the smart trainer were both connected. Low Power Mode was off. The
owner unplugged and locked the iPad after the probe was confirmed logging (60 of 60 heart-rate
notifications in the minute before the lock).

**Deviation, recorded before the run: there was no Android reference recording.** N_ref is the
strap's nominal 1 Hz over wall-clock time, not §3.1's simultaneous foreground recording.

#### The 2-hour V1 run of 2026-11-30: the probe log, per window

The windows come from the probe's `visibility` rows.

| Window | Length | Heart-rate notifications | Trainer (2AD2) notifications | Longest heart-rate gap | JS ticks |
|---|---|---|---|---|---|
| Visible, before the lock | 107 s | 100 | 101 | 1.6 s | 106 |
| **Locked 1** | **5,339 s** | **5,333** | 5,339 | **2.2 s** | 2,670 (throttled to 0.5 Hz) |
| Visible (brief unlock) | 5 s | 5 | 5 | 1.1 s | 5 |
| **Locked 2** | **1,957 s** | **1,955** | 1,958 | **1.6 s** | 979 |
| Visible, after | 34 s | 34 | 33 | 1.6 s | 34 |

- **Locked in total**: 7,296 s. Heart-rate notifications: 7,288 of a nominal 7,296 (99.9 %).
- **Gaps**: no gap over 3 s in heart rate, trainer data or ticks across the whole run.
- **Reloads**: one `boot` row, so the page never reloaded.
- **JS timers** were throttled to about 0.5 Hz while hidden. BLE notification callbacks were not.

#### The 2-hour V1 run of 2026-11-30: the recorded read-back

`__s1.recorded`, through `ActivityStore.getStreamSet`, on the activity saved from the run, over the
whole ride:

- **Slots and present**: 8,303 slots, 6,811 present.
- **Missing runs**: two, both **after the strap was taken off**: one at 7,434 s for 19 s, one at
  7,468 s for 835 s. The probe's last heart-rate notification was at 7,428 s. **`missingRuns` lists
  runs of 3 s or more only**, so it says nothing about shorter holes.

**N_ios, over the locked windows that §2.1 defines it over.** The saved ride's heart-rate `present`
bitmask, decoded on the iPad (it agrees with the read-back: 6,811 present in total), counted per
locked window in ride seconds:

| Locked window (ride seconds) | Slots | Present | Missing runs by length |
|---|---|---|---|
| 1: 74–5412 | 5,338 | 4,871 | 465 × 1 s, 1 × 2 s |
| 2: 5418–7374 | 1,956 | 1,788 | 168 × 1 s |
| **Both** | **7,294** | **6,659 (91.3 %)** | **633 × 1 s, 1 × 2 s; none longer** |

**N_ios = 6,659 of 7,294 locked slots.** The longest missing run while locked is 2 s, which matches
the probe's longest notification gap of 2.2 s. Over the whole ride, 8,303 − 6,811 − 19 − 835 =
**638** missing slots lie outside the two listed runs, all of them 1 s or 2 s holes. They are
consistent with notifications at about 1 Hz binned by wall-clock second: a strap at about 1 Hz
sometimes lands two notifications in one second and none in the next, and §2.1's stamping at
second resolution puts both in one slot. The probe's own second-resolution count agrees (6,775
slots from 7,427 notifications).

#### The 2-hour V1 run of 2026-11-30 against §2.2

| Criterion | Result |
|---|---|
| **T1** (N_ios ≥ 0.98 × N_ref) | **Pass on notification count**: 7,288 of a nominal 7,296, 99.9 %. A sound stand-in here: no notification gap exceeded 2.2 s and the JS ticks were continuous at about 0.5 Hz while locked, so JS ran throughout and **no queued burst was delivered on resume**, which is the loss §2.1's slot count exists to expose |
| **T2** (no run of more than 10 missing slots) | **Pass** while the strap was worn: the longest missing run in the locked windows is 2 s |
| **T3** (no `boot` in the window) | **Pass** |

**T1 by present slots, as §2.1 defines it, was not measurable.** N_ios is 6,659 of 7,294 locked
slots (91.3 % of the nominal), and the shortfall is the second-binning artefact above: 1–2 s holes
beside seconds that received two notifications. The Android reference would show the same
artefact, which is why §2.2 judges N_ios against a recording and not against a nominal rate. With
no reference, the slot ratio cannot be judged against the line. **The owner accepted the
notification-count evidence in its place** (§5.3). The 0.97–0.99 repeat rule of §2.2 does not
arise: the ratio that was judged is 0.999.

### 5.1 The research's §8 items

- **Item 1** (whether JS in WKWebView receives notifications for 2 hours with the screen locked,
  under any variant): **answered, yes, under V1 with Low Power Mode off, on an iPad on iPadOS 18.**
  The 2-hour V1 run of 2026-11-30 held 7,296 locked seconds with 99.9 % of the strap's nominal heart-rate notifications
  reaching JavaScript, no heart-rate gap over 2.2 s, trainer data complete and no page reload. JS
  timers were throttled to about 0.5 Hz while locked, and BLE callbacks were not. Not answered:
  Low Power Mode on, and an iPhone.
- **Item 2** (whether `HKWorkoutSession` on iPhone keeps JS running, and which background-mode key
  an iPhone needs for it): **open, and not answerable here**. No iPhone, and the iPad is not on
  iOS 26. It **still waits for an iPhone**. V1's pass means no branch of §2.3 needs it for D-7.
- **Item 5** (whether a free account can use Background Modes and HealthKit, and how long free
  provisioning lasts): **partly answered.** A Debug build carrying `UIBackgroundModes` =
  `bluetooth-central` installed and kept receiving notifications for two locked hours, so the
  background mode was in effect on that signing. Which account signed it was **not recorded**, so
  whether a free account can do the same, and how long free provisioning lasts, stay open.
  HealthKit is not tried, because V3 is not run.

### 5.2 What the run does not cover

- **Low Power Mode on.** §2.3 makes a variant pass only with it off and on. It was not run.
- **The reference.** T1 and T2 were judged against the strap's nominal rate, not a simultaneous
  recording, so a strap drop and an iOS drop cannot be told apart. At 99.9 % with no gap over 2.2 s
  there is no loss for that distinction to explain.
- **The iPad's other states** (runs 5 and 6), **an iPhone**, and **any iOS 26 behaviour**.

### 5.3 The owner's ruling, 2026-11-30

Posted on #3530: "run 1" of 2026-11-30 (the 2-hour V1 run of 2026-11-30, §5 row 2: Low Power Mode
off, 7,296 s locked, 99.9 % of heart-rate notifications, longest gap 2.2 s, no reload, trainer data complete) is
**enough to close S1 for the App Store**. The Android reference run and the Low Power Mode **on**
run are **skipped, not deferred**, and this write-up records both as not measured by owner
decision. If a rider later reports data lost with Low Power Mode on, that is a new issue (the fix
being to tell the rider, or to keep the screen awake during a ride).

## 6. Recommendation for D-7 and D-9

**Not written until §5 is filled.** What it will say is fixed by §2.3 now, so that it cannot be
chosen after the numbers:

*Note, 2026-11-30: §5 is now filled with the 2-hour V1 run of 2026-11-30, and §6.1 below applies
this mapping to it. The sentence above and the table below are kept as pre-registered.*

| §5 shows | D-7 | D-9 |
|---|---|---|
| V1 passes | Keep `@capacitor-community/bluetooth-le`, plus an upstream pull request for CoreBluetooth state restoration ([#1763](https://github.com/openzigs/onyourleft/issues/1763)); a vendored MIT fork only if upstream does not take it | **17** |
| V1 is a conditional pass (fails with Low Power Mode on) | As for a pass, with Low Power Mode named for the owner as the open question | **17**, with the same question |
| V1 fails, V4 passes | A custom AGPL component that buffers natively and replays through the unchanged parsers | **17** |
| V1 and V4 fail | None: ADR 0018 D-4 applies and the reversal is considered as a different epic | Open: **26** only if an iPhone run of V3 passes, and that also needs D-6 (HealthKit) re-ruled before #1765 |

### 6.1 The recommendation, written 2026-11-30 from §5

**Which row applies.** §5 shows V1 passing its 2-hour run with Low Power Mode off (T1 on
notification count, T2 and T3), and **no run with Low Power Mode on**, skipped by owner decision.
That is not the conditional-pass row, which needs a **fail** with Low Power Mode on, and no V1 fail
exists, so neither of the last two rows applies. The owner ruled the Low Power Mode off run enough
to close S1, so the row that applies is **"V1 passes"**, with the two gaps that ruling accepted
named below.

- **D-7: keep `@capacitor-community/bluetooth-le`**, plus an upstream pull request for CoreBluetooth
  state restoration ([#1763](https://github.com/openzigs/onyourleft/issues/1763)); a vendored MIT
  fork only if upstream does not take it. No native buffer (V4) and no custom component.
- **D-9: 17.**
- **ADR 0018 D-4 is not triggered** on this device: the kill criterion of §2.3 is not met.
- **Accepted by the owner, not measured**: Low Power Mode on, and T1 by present slots against a
  simultaneous reference (§5). A rider's report of data lost with Low Power Mode on is a new issue,
  per §5.3.

The owner rules on #15. #1754 records the measurement.
