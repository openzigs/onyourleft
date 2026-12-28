# ADR 0018: One client on more platforms — Capacitor for iOS, and no desktop client yet

- **Status**: Accepted
- **Date**: 2026-09-09
- **Deciders**: the repository owner, on the question
  [#15](https://github.com/openzigs/onyourleft/issues/15) names as *"the decision this epic must
  make first"*. Drafted as engineering work; the ruling is the owner's, because two of the four
  options are foreclosed by a **licence** and `CLAUDE.md` §3 makes those answerable before the code
  is written
- **Issue**: [#15](https://github.com/openzigs/onyourleft/issues/15)
- **Number**: **0018**. Every number from 0001 to 0017 was written and `CLAUDE.md` §7 recorded 0018
  as the next free one with no live reservation — the check §7 asks for before a number is taken.
  The same pull request moves that sentence and
  [`docs/architecture.md`](../architecture.md)'s index on to 0019
- **Supersedes**: nothing
- **Extends**: [ADR 0008](0008-mobile-client-architecture.md) D-1, which chose Capacitor **for
  Android and the trainer game**. This carries the same choice to iOS and says why the reasons
  transfer — and, more usefully, records the one place ADR 0008 did not have to look
- **Relates to**: [ADR 0001](0001-licence.md) and `CLAUDE.md` §3, which decide two of the options
  below without reference to any technical merit

---

## Context

#15 exists for one capability the web client cannot have at any quality: **recording while the phone
is in a jersey pocket.** Everything else it lists — iOS at all, Safari and Firefox on the desktop,
Chrome on Linux without a flag — is reach. Background recording is the reason.

Its own revision block did most of this ADR's research already, on 2026-09-03, and this document's
job is to turn that into a decision rather than to redo it. Three findings from it are load-bearing
and are restated here because an ADR that cites a issue body ages badly when the issue is edited:

**1. Two options are foreclosed by architecture, not by licence.** Flutter and Kotlin Multiplatform
each fork `packages/sensors` into a second language. #15's *first* acceptance criterion is that the
mobile client uses #39's sensor interface **with no changes to the interface itself**, *"a diff of
`packages/sensors`-equivalent shows adapter additions only."* A second implementation in a second
language is not an adapter addition. That is the whole argument and it does not need a licence.

> ⚠️ A licence argument against Flutter **was considered and withdrawn**, and #15 records it so
> nobody reopens Flutter on discovering it: `flutter_blue_plus` 2.3.12 did relicense to a
> proprietary "FlutterBluePlus License v1.5", but `flutter_reactive_ble` 5.5.0 is BSD-3-Clause and
> OSI-approved. **Flutter is struck on the criterion above, not on that.**

**2. `webbluetooth` publishes licence-variant majors.** 3.x bundles MIT SimpleBLE 0.6.1; **4.x is
BSD-3, 5.x is GPL-3.0, 6.x is BUSL-1.1**. A desktop client built on it is one careless major bump
away from either a copyleft obligation or a non-OSI licence — and `CLAUDE.md` §3 makes the second
fatal everywhere and the first fatal under `packages/`. `DEP001` would catch it, which is the system
working; the point is that the *dependency* is unusually load-bearing for a version pin.

**3. The spike's hypothesis was mis-framed, and this is the correction that matters most.** A
foreground service keeps the *process* alive, and `BluetoothGatt` connections are held by the
process, so **connections survive** — that was never the risk. The real question is whether **the
WebView keeps delivering notification callbacks into JavaScript while the Activity is
backgrounded.** If the WebView is suspended under memory pressure, the connections stay open, the
samples go nowhere, and the failure is silent: software that looks like it is working and loses an
hour. *That* is the hybrid go/no-go, not "does background BLE work".

### What is already built, and what it constrains

[#87](https://github.com/openzigs/onyourleft/issues/87) created `apps/mobile`: a Capacitor shell, a
generated Android project, a `connectedDevice` foreground service, and a BLE adapter implementing
#39's interface unchanged. `capacitor.config.ts` sets `webDir: '../web/dist'`, so the shell wraps
**apps/web's build** — there is one client, and `CLAUDE.md` §4h explains at length why the trainer
game lives in `apps/web` because of it.

⚠️ **And six of #87's eight acceptance criteria were never verified.** `apps/mobile/README.md` §4 is
the table: no Android SDK in the container, `dl.google.com` refused by the egress proxy, nothing in
`android/` ever compiled, the merged manifest never asserted. That is not an argument against
Capacitor. It is the reason this ADR's decision is **conditional** rather than final, and the
condition is stated in D-4.

### The field

Read from each project's own metadata on 2026-09-02, carried from #15's revision block:

| Option | Version | Licence | Verdict |
| --- | --- | --- | --- |
| **Capacitor + `@capacitor-community/bluetooth-le`** | 8.3.0, 2026-08-13 | MIT | **Chosen.** Already in the tree; one client; #39's interface unchanged |
| `react-native-ble-plx` | 3.5.1, 2026-02-18 | ⚠️ **contradictory** | Viable but forks the UI. Its `LICENSE` is Apache-2.0 while `package.json` says MIT — both permissive, nothing blocked, contradiction unresolved upstream |
| `react-native-ble-manager` | 12.5.1, 2026-07-06 | Apache-2.0 | Viable; same fork cost |
| `btleplug` + `tauri-plugin-blec` | btleplug 0.12.0 | — | btleplug's own README states **Tauri is not supported by its maintainers** |
| `webbluetooth` (npm) | 3.7.0, 2026-04-17 | MIT **only in 3.x** | Desktop only. See finding 2 |
| Flutter / Kotlin Multiplatform | — | — | **Struck on #15's first criterion**, not on licence |

---

## Decision

### D-1 — iOS ships as a **Capacitor** target of the existing shell, not as a second client

`npx cap add ios` against `apps/mobile`, wrapping the same `apps/web` build the Android shell
already wraps. Not React Native, not Flutter, not a native Swift app.

The reasoning is one criterion and one fact. The criterion is #15's first: the sensor interface must
not change, and every non-hybrid option reimplements it. The fact is that the alternative is not
"one more client" but **two more** — an iOS client that shares nothing with Android is a third
codebase for the same product, and #15's own scope says *"this is the same product on more
platforms, not a different one."*

⚠️ **The cost is honest and it is the WebView.** Everything in finding 3 applies to iOS as well as
Android, and iOS additionally suspends a backgrounded WebView far more aggressively than Android
does. D-4 is what stops that being discovered after the code is written.

### D-2 — **No desktop client is built yet**, and `webbluetooth` is pinned within 3.x if one ever is

#15 lists Safari, Firefox and flagless Linux Chrome as reach. Reach is not the reason the epic
exists — background recording is — and a desktop client serves people sitting at a desk, which is
the one place the web client already works.

If one is built, `webbluetooth` is pinned `3.x` with an exact version and the reason recorded at the
pin, per finding 2. **A major bump of that package is a relicensing event**, and it would arrive
looking like a Dependabot chore.

### D-3 — Android is where the spike runs; **iOS is where it ships**

#15's own words, kept because the reasoning is right: Android is the harder background case and the
cheaper loop — no Mac, no $99/yr membership, no review queue, and `adb dumpsys` for ground truth.
But Android Chrome already has Web Bluetooth through
[#40](https://github.com/openzigs/onyourleft/issues/40), so a native Android client re-serves people
who are already served, while **iOS is at zero**.

Learn on the platform that is cheap to learn on. Ship on the platform with the gap.

### D-4 — This decision is **conditional on one measurement**, and the measurement is named

D-1 is reversed if the WebView does not deliver notification callbacks to JavaScript while
backgrounded. The measurement is #15's second acceptance criterion and it is not negotiable down to
a demonstration:

> A 2-hour ride recorded with the app backgrounded and the screen off produces a sample count within
> a stated tolerance of a simultaneous foreground recording.

⚠️ **"Background recording works" without a measured sample count is not a result.** #15 says so and
it is the exact failure users report as *"it lost the last hour"*.

Until that measurement exists, `apps/mobile` is an Android shell that pairs and controls a trainer
in the foreground, and this ADR's D-1 is a **direction rather than a shipped claim**. Nothing in the
README, the issue tracker or a release note may say otherwise.

### D-5 — No iOS project is generated until somebody can build it

`cap add ios` writes an Xcode project, a Podfile and a `.xcworkspace`. In this repository, right
now, **nobody can compile any of it**: there is no Mac, no Xcode, and no Apple Developer membership.

`apps/mobile/README.md` §4 already records what committing an unbuildable Android tree cost — six of
eight criteria unverifiable, and a committed `gradle-wrapper.jar` whose checksum could not be
checked. Generating a second, larger unbuildable tree would repeat that at greater cost and produce
exactly the false pass that file warns about: green typechecks and green tests over code no build
has ever seen.

**So the iOS platform files land in the pull request that can build them**, and not before.

---

## Consequences

**What this buys.** One client, one sensor interface, one FIT encoder — and #15's sixth criterion
becomes structurally true rather than something to re-assert per platform:
`apps/web/src/transfer/cross-client-fit.test.ts` asserts the bytes *and* the three facts that make
them the same bytes, so a second encoder arriving under `apps/mobile` is a red test.

**What it costs.** The WebView is now on the critical path for the one capability this epic exists
to deliver, and it is the part nobody has measured. If D-4's measurement fails, the fallback is
React Native — which means an adapter rewrite against `react-native-ble-plx` and the UI forked,
paying exactly the cost D-1 declined. That is the risk, stated plainly rather than discovered.

**What stays true whatever happens.** ANT+ is out on every platform, permanently — owner decision
D2, and `SCOPE001` now checks package manifests as well as source, which closes the *"dependency"*
half of #15's fifth criterion that the rule had never covered.

**What is not decided here.** Whether a desktop client is ever built; which of iOS's background
modes are declared; and how OEM battery-optimisation prompts are presented on Android. Each needs
the D-4 measurement first, because each is a different answer depending on whether the WebView keeps
delivering.

## What would make this ADR wrong

- **The D-4 measurement fails on either platform.** Then D-1 is wrong and React Native is the
  answer, at the cost this document already names.
- **`@capacitor-community/bluetooth-le` relicenses.** It is MIT today and `DEP001` watches it. The
  same thing happened to `flutter_blue_plus` between versions, which is why this is written down
  rather than assumed.
- **Apple changes what a backgrounded WebView may do**, in either direction. The measurement is
  dated for that reason and a re-measurement is a new spike write-up, not an edit to this one.
- **A desktop client becomes the point rather than reach** — a rider who wants Firefox on a laptop
  in a shed with a trainer is a real person, and if that turns out to be most of the demand then D-2
  is answering the wrong question.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-01** — **D-4's measurement has been taken once, on iOS, and D-1's condition held on the
  device it was taken on.** Spike S1 ([#1753](https://github.com/openzigs/onyourleft/issues/1753))
  is written up in
  [`docs/spikes/0044-ios-web-view-ble-notifications-with-the-screen-locked.md`](../spikes/0044-ios-web-view-ble-notifications-with-the-screen-locked.md).
  The variant that passed is **V1**: the `bluetooth-central` background mode alone, with JavaScript
  fed through `@capacitor-community/bluetooth-le` 8.3.0's `notifyListeners`, in a Debug build on
  Capacitor 8.5.3. The tolerance was stated in the write-up's §2.2 on 2026-11-29, before any 2-hour
  run: **T1** at least 0.98 of the reference's count over the locked window, **T2** no run of more
  than 10 consecutive missing slots, **T3** no page reload inside the window. The run of 2026-11-30
  (the write-up's §5 row 2) was made on **a test iPad on iPadOS 18**, unplugged and locked for
  **7,296 s**, with Low Power Mode off: **7,288 heart-rate notifications reached JavaScript against
  a nominal 7,296 (99.9 %, against T1's 98 %)**, the longest gap was 2.2 s (T2), and the page never
  reloaded (T3). So D-1 now rests on a measurement rather than being only *"a direction rather than
  a shipped claim"*, and D-4's reversal to React Native is not triggered. ⚠️ **What was not
  measured, and what this entry therefore does not say.** T1 was judged on notification count
  against the strap's nominal rate, because there was no simultaneous foreground recording: the
  present-slot count D-4's wording asks for was 6,659 of 7,294 locked slots, and with no reference
  it could not be judged against the line. Low Power Mode on, the Android reference, an iPhone,
  any iOS 26 behaviour and the iPad's other states (another app full screen, Split View) were not
  run; the owner ruled the one run enough to close S1 on 2026-11-30 and those runs skipped, not
  deferred (write-up §5.3). The run was a measurement build, not a release: it does not show that
  background recording works in the shipped app, which is the 2-hour validation of
  [#1767](https://github.com/openzigs/onyourleft/issues/1767), and it does not cover a ride after
  iOS terminates the app, which is [#1763](https://github.com/openzigs/onyourleft/issues/1763) and
  [#1766](https://github.com/openzigs/onyourleft/issues/1766). The Bluetooth bridge and the
  minimum iOS that follow from the run are **the owner's decisions, not this entry's**, and they are
  recorded where they were made, on #15: the
  [ruling of 2026-10-27](https://github.com/openzigs/onyourleft/issues/15#issuecomment-6439217385)
  that D-7 and D-9 wait for S1, and the
  [ruling of 2026-11-30](https://github.com/openzigs/onyourleft/issues/15#issuecomment-7283737059)
  that made them. (#1754)
- **2026-12-01** — **Two of D-5's statements of fact have drifted.** *"There is no Mac, no Xcode"*
  is no longer true: the project now has a Mac with Xcode 27.2. Membership of the Apple Developer
  Program is still outstanding ([#1749](https://github.com/openzigs/onyourleft/issues/1749)). And
  *"`cap add ios` writes an Xcode project, a Podfile and a `.xcworkspace`"* is not what Capacitor 8
  does: it uses Swift Package Manager, so it writes no Podfile and no standalone `.xcworkspace`,
  because both plugins in use (`@capacitor-community/bluetooth-le` and `@capacitor/splash-screen`)
  ship a `Package.swift`. `apps/mobile/ios/` has an `App.xcodeproj` and a `CapApp-SPM` package,
  and no Podfile. D-5's own rule is unchanged: the iOS platform files landed in the pull request
  that could build them, [#1756](https://github.com/openzigs/onyourleft/issues/1756), whose `ios`
  job builds them unsigned for the simulator on `macos-latest` in CI. A local build on that Mac
  meets *"the pull request that can build them"* as well as CI does. (#1754)
- **2026-12-22** — **The entry of 2026-12-01 points to the owner's D-7 on #15 as the ruling on the
  Bluetooth bridge, and for iOS pairing that ruling is no longer the whole of it.**
  [ADR 0111](0111-ios-18-pairs-sensors-through-accessorysetupkit.md), accepted by the owner on
  2026-12-22, supersedes D-7 for iOS pairing only: on iOS and iPadOS 18 and later a sensor is paired
  through Apple's AccessorySetupKit sheet, with the plugin's list as fallback.
  `@capacitor-community/bluetooth-le` still does every GATT call, and D-9 (iOS and iPadOS 17 as the
  minimum) is kept. No decision of this ADR changes. (#3604)
- **2026-12-28** — **The entry of 2026-12-22 is no longer true: the owner's D-7 on #15 is the whole
  ruling on the Bluetooth bridge again.** [ADR 0120](0120-the-ios-app-pairs-sensors-from-its-own-list-again.md)
  supersedes ADR 0111, so on every iOS version a sensor is paired from the plugin's own list.
  No decision of this ADR changes. (#5031)
