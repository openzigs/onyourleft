# ADR 0120: The iOS app pairs sensors from its own list again, and Apple's sheet is switched off

- **Status**: **Accepted, 2026-12-28**, by the owner, whose decision of that day
  [#5031](https://github.com/openzigs/onyourleft/issues/5031) records
- **Date**: 2026-12-28
- **Deciders**: **the owner**, for D-1. The author wrote D-2 to D-4 to carry it out
- **Issue**: [#5031](https://github.com/openzigs/onyourleft/issues/5031)
- **Number**: **0120**, the next free number in the three numbering records on 2026-12-28; no open
  pull request adds an ADR with that number
- **Supersedes**: [ADR 0111](0111-ios-18-pairs-sensors-through-accessorysetupkit.md), whole. The
  owner's **D-7** on [#15](https://github.com/openzigs/onyourleft/issues/15) (*"keep
  `@capacitor-community/bluetooth-le`"*), which ADR 0111 superseded for iOS pairing, holds for iOS
  pairing again. ADR 0111 and ADR 0018 each gain one dated `## Amendments` pointer here
  ([ADR 0013](0013-adr-amendments.md))
- **Relates to**: [#3604](https://github.com/openzigs/onyourleft/issues/3604),
  [spike 0045](../spikes/0045-accessorysetupkit-pairing-and-ios-26-bluetooth-relaunch.md),
  [#3970](https://github.com/openzigs/onyourleft/issues/3970) (the spike's device rows),
  [#4325](https://github.com/openzigs/onyourleft/issues/4325) and
  [#4332](https://github.com/openzigs/onyourleft/issues/4332) (the steering controller and the sheet)

## Context

ADR 0111 made Apple's AccessorySetupKit (ASK) sheet the way to pair a sensor on iOS and iPadOS 18 and
later, with the app's own list behind a second button. No App Store release has had it: 0.9.0 pairs
from the app's own list, and 0.10.0 would have been the first with the sheet.

On 2026-12-28 the 0.10.0 release candidate could not pair a smart trainer on an iPad on iPadOS 27.

- The trainer was awake, no other device held it, and it was advertising the Fitness Machine service
  (`0x1826`): a second Bluetooth device beside it heard it throughout.
- The same commit, built without the four `NSAccessorySetup…` keys in `Info.plist` and with nothing
  else changed, paired it from the app's own list on the first try.
- That iPad had the earlier release installed before, and had paired there through CoreBluetooth.

⚠️ **Why the sheet did not find the trainer is not known.** ADR 0111's Context records a device run in
which the sheet listed a trainer by service UUID, and does not say on which iPadOS version. The
version, the earlier CoreBluetooth pairing and the trainer itself are all things that may matter, and
none has been tested apart from the others. This ADR names no cause.

The fallback was no way round it. With the keys declared, CoreBluetooth sees only accessories set up
through ASK (spike 0045 §2.3), so *Can't find your smart trainer?* opens a list that may hold nothing.
A rider whose sensor the sheet does not show then has no way to pair it at all.

## Decision

### D-1 — The app's own list, on every iOS version

The iPhone and iPad app pairs every sensor from its own list, the plugin's, as the 0.9.0 release does.
There is one *Pair* button for each kind, no *Can't find your …?* and no sentence about two ways to
pair. *Bluetooth is off* is said whenever CoreBluetooth reads off.

### D-2 — `Info.plist` declares no AccessorySetupKit key

None of the four, and CI refuses a built app that has any key starting `NSAccessorySetup`
(`apps/mobile/tools/ios-ci.mjs` §`builtAppProblems`). The keys alone decide it: without
`NSAccessorySetupKitSupports`, `AccessorySetupPlugin.swift` answers `available: false`, and the
transport and the Devices screen do what they do on iOS 17.

### D-3 — The sheet's code stays, switched off

The Swift, `apps/mobile/src/ble/accessory-setup.ts` and the Devices screen's second button are kept
with their tests. What was tested is then what would be switched on, and this change is only the one
the device run proved.

### D-4 — What is measured before the sheet returns

On real devices, each result written down with the iOS major version it was seen on, and then a new
ADR:

1. **The current iOS major version**, not only an earlier one: the sheet lists and pairs there.
2. **A trainer by its service UUID** (`0x1826`): found by the sheet, connected, and a resistance or
   power target acknowledged.
3. **An update from a release that paired through CoreBluetooth**: the app updated in place, with a
   trainer the earlier release had paired. Both the remembered sensor and a new pairing work.
4. **The fallback list**: with the keys declared, what *Can't find your …?* lists for a sensor that
   the sheet does not show. If it lists nothing, the sheet does not return without another way to
   pair.

A simulator shows none of these, because it invalidates an ASK session (spike 0045 §2.1 S3).

## Consequences

- 0.10.0 pairs as 0.9.0 does, so an update from the App Store changes nothing about pairing.
- A steering controller is found by the plugin's scan, so #4325 and #4332 matter only if the sheet
  returns.
- A sensor set up through the sheet in a test build may stay under Settings, Accessories, and may have
  to be paired again. That has not been checked, and only testers can meet it.
- The app carries code no rider reaches. If D-4 is not measured, a later change should take it out.
- #1763's relaunch after iOS ends the app is not affected: ADR 0111 records that it happened with and
  without ASK.

## What would make this ADR wrong

- The app's own list failing to find a sensor on an iOS version where Apple's sheet finds it.
- Apple requiring AccessorySetupKit of an app that pairs Bluetooth sensors.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-31** — **The first Consequence, "an update from the App Store changes nothing about
  pairing", is not true of what the app says.** 0.10.0 pairs as 0.9.0 does: the same list, and the same
  press. But it also carries [#3605](https://github.com/openzigs/onyourleft/issues/3605), which 0.9.0
  does not, and two messages differ. When the connection to a chosen sensor times out, or the system
  says that the sensor is not found or is busy, 0.10.0 says that it may be connected to another device
  or app. For any other failed connection it still says 0.9.0's sentence, that the sensor was found and
  the connection did not come up. When a remembered sensor does not come back at launch, and no other
  of its kind does, 0.10.0 says the same new sentence; 0.9.0 said nothing.
  No decision changes ([#5033](https://github.com/openzigs/onyourleft/issues/5033)).
