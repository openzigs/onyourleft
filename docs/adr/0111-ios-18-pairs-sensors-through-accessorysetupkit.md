# ADR 0111: iOS 18 and later pairs sensors through AccessorySetupKit, with the plugin's list as fallback

- **Status**: **Accepted, 2026-12-22**, by the owner, with each of the six questions under "Questions
  for the owner" answered as recommended: Q1 yes, Q2 yes, Q3 yes, and the device check decides it;
  Q4 a follow-up issue ([#4325](https://github.com/openzigs/onyourleft/issues/4325)); Q5 no
  migration item now; Q6 yes
  ([ruling](https://github.com/openzigs/onyourleft/pull/4323#issuecomment-7949503340)). An earlier
  acceptance in the same terms was recorded in that pull request on 2026-12-12. The owner decided
  the direction on 2026-12-01 on [#3604](https://github.com/openzigs/onyourleft/issues/3604)
- **Date**: 2026-12-12
- **Deciders**: **the owner**. The author writes the decision down
- **Issue**: [#3604](https://github.com/openzigs/onyourleft/issues/3604), after spike
  [#3602](https://github.com/openzigs/onyourleft/issues/3602)
  ([`docs/spikes/0045-accessorysetupkit-pairing-and-ios-26-bluetooth-relaunch.md`](../spikes/0045-accessorysetupkit-pairing-and-ios-26-bluetooth-relaunch.md))
- **Number**: **0111**, the next free number on `main` on 2026-12-12; no open pull request adds a
  file under `docs/adr/` with that number
- **Supersedes, in part**: the owner's decision **D-7** on [#15](https://github.com/openzigs/onyourleft/issues/15)
  ([ruling of 2026-11-30](https://github.com/openzigs/onyourleft/issues/15#issuecomment-7283737059):
  *"keep `@capacitor-community/bluetooth-le`"*), as ADR 0018's amendment of 2026-12-01 records it,
  **for iOS pairing only**. The plugin still does every GATT call. **D-9** (iOS and iPadOS 17 is the
  minimum) is kept. On acceptance, ADR 0018 gains one dated `## Amendments` pointer here
  ([ADR 0013](0013-adr-amendments.md)); no other ADR's body is edited
- **Relates to**: [ADR 0003](0003-platform-support-matrix.md) (its amendment of 2026-11-26 on TN3115
  note 5), [#1763](https://github.com/openzigs/onyourleft/issues/1763) (state restoration),
  [#1762](https://github.com/openzigs/onyourleft/issues/1762) (the iOS traits),
  [#3605](https://github.com/openzigs/onyourleft/issues/3605) (a sensor held by another device)

## Context

The iOS app pairs through the plugin's `requestDevice`, a plain list of the devices it scanned.
Apple's AccessorySetupKit (ASK), on iOS and iPadOS 18 and later, offers a system sheet instead: it
shows the app's own name and picture for each kind of accessory, sets the accessory up for this app,
and hands back a CoreBluetooth identifier.

Spike 0045 found, at the desk:

- **ASK is iOS 18.0 and later**, and with deployment target 17.0 the framework is weak-linked with no
  build setting changed (§2.1 S6), so one build serves both.
- **Four `Info.plist` keys**, each non-empty: `NSAccessorySetupKitSupports` (`Bluetooth`),
  `NSAccessorySetupBluetoothServices`, `NSAccessorySetupBluetoothNames` and
  `NSAccessorySetupBluetoothCompanyIdentifiers`. An empty names or company-identifier list
  **crashed the app at launch** in the simulator (§2.1 S1, S2).
- **ASK replaces CoreBluetooth pairing on 18 and later**, it does not sit beside it (§2.3, an Apple
  DTS reply): CoreBluetooth reads `poweredOff` until the first accessory is set up, and scans see
  only accessories set up through ASK.
- **The hand-off needs no shim on paper**: the plugin's `getDevices` is
  `retrievePeripherals(withIdentifiers:)`, the call Apple's sample makes with ASK's identifier.
- **No new usage string and no App Privacy change** (row 5): ASK collects nothing the app sends
  anywhere. `NSBluetoothAlwaysUsageDescription` stays, for iOS 17.
- **A sheet asked for in the background is refused**, `ASErrorDomain` 550, *"Picker restricted due
  to application in background"*.

And, as the owner's decision of 2026-12-01 on #3604 records from the device rows:

- The sheet listed and paired **an FTMS trainer and a heart-rate strap by service UUID alone**.
- The plugin connected to and streamed from an ASK accessory by its `bluetoothIdentifier`, with no
  extra prompt, and an FTMS Request Control was acknowledged.
- **Relaunch after iOS ended the app happened with and without ASK**, so this is a decision about
  the pairing screen only. #1763's restoration goes ahead either way, and the owner ruled the same
  day that it lives in our own native code (`RideRestorationCentral.swift`), not an upstream PR.
- 550 was seen twice. A trainer still held by another device retrieved nothing, which #3605 tells
  the rider.

## Decision

1. **Where.** The iOS app on iOS and iPadOS **18 and later**. iOS 17 pairs through the plugin's list
   exactly as today. Android and the browser are unchanged.
2. **The sheet is the preferred chooser; the list stays.** On the Devices screen each kind's *Pair*
   button opens Apple's sheet for that kind. Beneath it, *Can't find your …?* opens the plugin's
   list (`DiscoveryRequest.chooser: 'list'`). On iOS 17 there is no second button.
3. **Which kinds.** Four, one service each: FTMS `0x1826` (*Smart trainer*), Heart Rate `0x180D`
   (*Heart rate strap*), Cycling Power `0x1818` (*Power meter*) and CSC `0x1816` (*Speed or cadence
   sensor*). The trainer's request lists FTMS alone, because it is the kind that can be controlled;
   a power meter's or a speed sensor's lists what the plugin's list filters on today. A trainer that
   serves no FTMS is reached through the list.
4. **The plugin keeps GATT.** `ios/App/App/AccessorySetupPlugin.swift` (AGPL, under `apps/`) sets up
   and removes accessories and does nothing else: `activate`, `showPicker(kinds)`, `accessories()`,
   `remove(id)`. The accessory's `bluetoothIdentifier` is the plugin's `deviceId`, retrieved with
   `getDevices` before the first connect.
5. **The foreground rule.** No sheet is shown while the app is not in the foreground: the Swift
   refuses one unless the app is active, and after a 550 the web side opens none until the page has
   come back to the foreground.
6. **"Bluetooth is off" is not said before the first accessory.** With the sheet available and no
   accessory set up, CoreBluetooth's `poweredOff` reads as available, because the sheet is the way to
   the first one. With one set up, off is off.
7. **Forget lets go of the accessory**, so the sheet offers it again.
8. **`Info.plist`.** The four keys. The names list holds the placeholder `OYL-ASK-UNUSED` and the
   company identifiers `FFFF` (the value the Bluetooth SIG reserves for tests): no descriptor uses
   either, and both lists must not be empty. CI holds all four in the built app
   (`tools/ios-ci.mjs` §`builtAppProblems`).

## Consequences

- Two pairing paths on iOS 18 and later, tested through the real transport and Devices screen with
  the two native plugins scripted (`src/ble/accessory-setup.test.ts`,
  `apps/web/src/views/DevicesView.accessory-sheet.test.tsx`). A simulator invalidates an ASK
  session, so that the sheet pairs is proved only on a device: the owner's check.
- The steering controller (Open Bike Control, `d273f680-…`) is not a kind the sheet lists (Q4).
- No migration item for sensors paired through CoreBluetooth before this lands (Q5).

## Questions for the owner

1. **Accept ASK on 18 and later with the list as fallback, as D-1 to D-8 say?** Recommended: yes.
2. **The trainer's sheet lists FTMS trainers only (D-3)?** Recommended: yes. The list behind
   *Can't find your smart trainer?* still shows every trainer that reports power.
3. **The list on 18 and later may see only accessories set up through ASK** (spike §2.3, DTS). If
   the device check shows *Can't find* listing nothing new, is a follow-up using iOS 26.1's
   filtered sheet (`filterDiscoveryResults`) the fix? Recommended: yes, and the check decides it.
4. **The steering controller on 18 and later.** Its pairing is the plugin's scan, which may find
   nothing new once ASK is declared. Recommended: a follow-up issue adds an Open Bike Control kind
   to the sheet and its service to `Info.plist`, checked on the iPad with this one.
5. **Riders of the first App Store release** pair through CoreBluetooth. After this update a
   remembered sensor may retrieve nothing; #3605 tells them, and they pair again through the sheet.
   Recommended: no `ASMigrationDisplayItem` now; revisit if the device check shows it is needed.
6. **Forget removes the accessory from Settings, Accessories (D-7)?** Recommended: yes, so Forget
   means the same thing on every platform.

## What would make this ADR wrong

- The device check showing the sheet cannot list a generic power meter or speed sensor by service
  UUID alone (spike §2.2's two Apple pages disagree): those kinds would then need the list.
- A sheet that does not answer at all on some iOS 18 build: the transport bounds `activate` at three
  seconds and falls back to the list.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-22** — **Decision 5's second clause describes code that was changed in review before this
  merged.** After a sheet refused as not active (550), the web side does not wait for the page to
  come back to the foreground: it holds nothing over, and the rider's next press asks again. The
  rule itself stands: no sheet is shown while the app is not in the foreground, because the web side
  opens none while the page is hidden and the Swift checks that the app is active on every ask. The
  latch was taken out because iOS also refuses while the app is only inactive (Control Center, a
  system alert), when the page sees no change of visibility to clear it. Where the questions say
  "D-1" to "D-8" they mean items 1 to 8 of the Decision; "D-7" and "D-9" in the header are the
  owner's decisions on #15. (#3604)
- **2026-12-28** — **The app no longer pairs through Apple's sheet: [ADR 0120](0120-the-ios-app-pairs-sensors-from-its-own-list-again.md)
  supersedes this ADR.** An iPad on iPadOS 27 could not pair a trainer through the sheet and paired it
  at once from the app's own list, in the same commit built without the four keys. The owner decided
  the same day that the app goes back to its own list. The sheet's code is still in the app, switched
  off, and ADR 0120 D-4 lists what is measured before it returns. (#5031)
