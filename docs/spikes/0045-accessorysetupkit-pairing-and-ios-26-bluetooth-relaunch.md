# Spike 0045: can the iOS app pair its sensors through AccessorySetupKit, and does that buy Bluetooth relaunch on iOS 26?

- **Date written**: **2026-12-01.** Every Apple page and forum thread in §6 was read that day. §2's
  simulator measurements were made that day with Xcode 27.2 and the iOS 26.1 simulator runtime. §3
  (the device protocol) and §5's mapping were written **before any device run**, so a device result
  is judged against a line drawn before it existed. A change to §5's mapping after a device run is a
  second write-up, not an edit
- **Issue**: [#3602](https://github.com/openzigs/onyourleft/issues/3602), a spike under the iOS epic
  [#15](https://github.com/openzigs/onyourleft/issues/15). It blocks
  [#1763](https://github.com/openzigs/onyourleft/issues/1763) (state restoration). The owner rules on
  D-7 and on #1763's scope on #15
- **Number**: **0045.** `docs/spikes/` on `origin/main` `33d2028db` holds files up to 0044, and no
  open pull request adds a file under `docs/spikes/` on 2026-12-01 (`SPIKE001`)
- **Read against**: `main` at `33d2028db`, with `@capacitor-community/bluetooth-le` **8.3.0** and
  `@capacitor/ios` **8.5.3** (`apps/mobile/package.json`), and the app's deployment target **17.0**
  (`apps/mobile/ios/App/App.xcodeproj`, D-9)
- **The measurement builds** (§3.2). **They are never merged** (the issue's constraint: throwaway code
  in a spike branch):
  - **ASK probe**: [`spike/issue-3602-ask-probe`](https://github.com/openzigs/onyourleft/tree/spike/issue-3602-ask-probe)
    at `343b1ab6cac85f65dc485d725dcc7d6b53511b39`
  - **Control**: [`spike/issue-3602-ask-probe-control`](https://github.com/openzigs/onyourleft/tree/spike/issue-3602-ask-probe-control)
    at `4c59853aac7dcd4c370d919684d9d3b54606a0b7`, the probe with the four ASK keys removed from
    `Info.plist`
- **Status of this document**: a **spike write-up**. It decides nothing (`docs/agents/conventions.md`
  §7). Rows 4 and 5 are answered (§4). **Rows 1–3 are owed by the owner at the bike** on a test
  iPad on iPadOS 26 or later, and §4 marks each of them *not yet measured*

> ## ⚠️ What this spike found before any device run, in one paragraph
>
> **The issue's premise is one reading of TN3115, not the only one.** TN3115's table answers **Yes**
> for *"App removed from memory"* with no note. Its iOS 26 note (note 5) is attached to the force-quit
> row, the Control Center row and, through note 3, the Airplane Mode row. Read literally, #1763's case
> (iOS ends the app under memory pressure) still relaunches on iOS 26 **without** AccessorySetupKit,
> and ASK adds relaunch after a **force-quit**. An Apple DTS engineer read note 5 that way in August
> 2026 (§1). Only a device can settle it, so row 3 runs a **control build without ASK** beside the ASK
> build (§3). Adopting ASK also has a fixed cost on iOS 18 and later: Apple says an app that adopts it
> **can no longer scan the old way** (§2.3). So pairing becomes two paths, ASK on 18+ and today's
> picker on 17. In the iOS 26.1 simulator, a session whose `Info.plist` name or company-identifier list
> was empty **crashed the app at launch** (§2.1). A background relaunch is expected to run **no
> JavaScript**, because no scene connects (§2.4). **The desk recommendation is: do not adopt ASK yet.
> Row 3's control decides it, by §5's mapping.**

### What this write-up leaves out, on purpose

**No device model, no exact OS build, no sensor brand and no account.** The device is *a test iPad on
iPadOS 26 or later*, and the sensors are *an FTMS trainer, a heart-rate strap and a power meter*. A
picker screenshot shows the sensors' own names; §4 records whether a kind was listed, never its name.
The probe logs counts and states, never a sensor value and never a coordinate (§3.2).

---

## 1. What TN3115 says, read literally

Apple's *TN3115: Bluetooth State Restoration app relaunch rules*, revised 2025-09-15 *"for iOS 26 and
iPadOS 26"*, read 2026-12-01. The table, with its note references as published:

| App or device state | Will the app be relaunched? |
|---|---|
| App suspended in memory | (see note 1) |
| **App removed from memory** | **Yes** |
| App crashed | Yes |
| App Force Quit by the user | No (see note 5) |
| Bluetooth power toggled | No (see note 2) |
| Control Center Bluetooth button toggled | Yes (see note 5) |
| Airplane Mode toggled | Yes (see note 3) |
| Device restarted | Yes (see note 4) |

Note 3 ends *"Also, see note 5."* Note 5 is the whole iOS 26 change: *"Starting in iOS 26 and iPadOS
26, only apps that use `AccessorySetupKit` to setup Bluetooth accessories will be relaunched."*

**Two readings, and they decide different things:**

| Reading | What it says about #1763's case (removed from memory) | What ASK buys |
|---|---|---|
| **Literal**: note 5 qualifies only the rows that cite it | Relaunched on iOS 26, ASK or not | Relaunch after a **force-quit**, and after the Control Center and Airplane Mode toggles |
| **Broad**: note 5 qualifies every relaunch on iOS 26 | Relaunched **only** with ASK | Every relaunch on iOS 26 |

The issue was written on the broad reading (*"#1763 … cannot meet its criteria on iOS 26+ without
ASK"*), and the 2026-11-26 amendment to ADR 0003 quotes note 5 without the rows it is attached
to. **The literal reading has Apple support:** in the forum thread *"BLE Broadcast Cannot
Relaunch User-Force-Quit App via AccessorySetupKit (iOS 26+)"* (August 2026), a DTS engineer wrote
*"My understanding, per TN3115, is that AccessorySetupKit will relaunch force-quit apps"* and told
the poster to validate *"normal exit behavior"* first. In the same thread, the poster's ASK app was
**not** relaunched after a force-quit on iOS 26.5, and the thread does not resolve that. Neither
reading is measured anywhere this spike could find. Row 3 measures both builds (§3.3).

## 2. What was found without a device

### 2.1 Measured in the simulator, 2026-12-01

Xcode 27.2, iOS 26.1 simulator runtime, the probe built unsigned as the `ios` shard of `rules.yml`
builds the app (`xcodebuild … -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO`),
launched with `node apps/mobile/tools/ios-ci.mjs launch`. A simulator has no Bluetooth: nothing here
says anything about pairing.

| # | What was run | What it showed |
|---|---|---|
| S1 | `Info.plist` with `NSAccessorySetupKitSupports = [Bluetooth]`, four services, and **empty** `NSAccessorySetupBluetoothNames` and `NSAccessorySetupBluetoothCompanyIdentifiers` arrays; `ASAccessorySession.activate` at plugin load | **The app crashed at launch.** The log: *"Fatal error: Activation failed. Error Domain=ASErrorDomain Code=100 'Unable to initialize ASAccessorySession. Info property list 'NSAccessorySetupBluetoothCompanyIdentifiers' does not have any values.'"* `ios-ci.mjs launch` reported the process gone at 30 s |
| S2 | The same with one company identifier (`FFFF`, the value the Bluetooth SIG reserves for tests) | The same crash, now naming `NSAccessorySetupBluetoothNames` |
| S3 | One placeholder name added (`OYL-ASK-PROBE`) | Launched and still running at 30 s. The session reported event **11** (`ASAccessoryEventTypeInvalidated`, from the SDK's `ASAccessoryEvent.h`) with no error, and never **10** (activated). Apple's ASK sample says it cannot run in Simulator, so this is the simulator, not a finding about devices |
| S4 | The control build (no ASK keys; the probe does not activate a session without them) | Launched, running at 30 s, JavaScript reached the native log (`js page boot`) |
| S5 | `node apps/mobile/tools/ios-ci.mjs built-app` on the S3 build | `ok`: the repository's own check of the built `Info.plist` and privacy manifests accepts the four ASK keys |
| S6 | `otool -l` on the S3 build (`App.debug.dylib`) and on a **Release device** build (`App`, `minos 17.0`) | `AccessorySetupKit` is linked **`LC_LOAD_WEAK_DYLIB`** in both, and CoreBluetooth `LC_LOAD_DYLIB`. No build setting was changed for this: the toolchain weak-linked it on its own. A weak framework that is missing at launch does not stop the binary loading, so a launch on iOS 17 is not refused by the loader (not yet run, row 4) |

**S1 and S2 make every list mandatory and non-empty.** The probe's names and company identifier are
placeholders that no sensor advertises; the descriptors (§2.2) match on service UUID alone.

### 2.2 What Apple's documentation says, read 2026-12-01

- **Availability.** AccessorySetupKit is iOS and iPadOS **18.0**+. `ASPickerDisplaySettings` is
  26.0+. Its `options`, `filterDiscoveryResults`, `ASDiscoveredAccessory` and
  `ASDiscoveredDisplayItem` are **26.1**+ in the SDK headers. The web page for
  `filterDiscoveryResults` says 18.0; the header says 26.1, and the probe follows the header.
- **Info.plist.** `NSAccessorySetupKitSupports` (`Bluetooth`), and with it
  `NSAccessorySetupBluetoothServices`, `…Names` and `…CompanyIdentifiers`. *"If your app tries to
  discover Bluetooth accessories during setup without supplying these keys and values, or uses
  identifiers, names, or services that it doesn't include in its information property list, the app
  crashes."* §2.1 S1–S2 shows that empty arrays count as not supplying them.
- **The descriptor: Apple's two pages disagree.** The `ASDiscoveryDescriptor` page's table marks
  `bluetoothServiceUUID` *or* `bluetoothCompanyIdentifier` as **required**, and a name substring,
  manufacturer data and service data as **optional**. The article *Discovering and configuring
  accessories* says a descriptor needs a service UUID or company identifier *"and at least one of"*
  a name substring, manufacturer data or service data. If the article is right, a generic heart-rate
  strap or power meter cannot be listed. They advertise no service data the app could match, and a
  vendor's name cannot be listed for every vendor. An FTMS trainer can: FTMS defines service data for
  its advertisement, with a machine-available flag and a machine-type field. **Row 1 measures which
  page holds**, with the descriptor at service UUID alone.
- **The picker.** It is a system sheet in a separate process over the app. It shows the
  **app-supplied** name and image (a 180 × 120 pt box, WWDC24 session 10203), and one item per
  matching device. With iOS 26.1's `filterDiscoveryResults`, the app is sent every discovery and can
  show each device under its advertised name (`ASDiscoveredDisplayItem`). Apple recommends binding
  `showPicker` to a button. `ASErrorCodePickerRestricted` (550) is *"Picker restricted due to
  application in background"* (the SDK's `ASErrors.h`).
- **The hand-off.** `ASAccessory.bluetoothIdentifier`: *"Use this identifier to establish a connection
  to the accessory."* WWDC24 10203 connects with `central.retrievePeripherals(withIdentifiers:)` and
  `central.connect`. It also says *"people will not be asked for permission to use Bluetooth"*, *"The
  CBCentralManager state will only become poweredOn when your app has paired accessories"* and *"Only
  accessories paired with your app will be returned in the scan results."*
- **Migration.** `ASMigrationDisplayItem` moves accessories paired through CoreBluetooth into ASK,
  and *"Don't initialize a `CBCentralManager` before migration is complete."* **The app has not
  shipped on the App Store**, so if ASK is adopted before release 1, no rider has an accessory to
  migrate.

### 2.3 ASK replaces CoreBluetooth pairing on iOS 18+, and does not sit beside it

From a DTS engineer, in the forum thread *"Handling BLE Permissions for CBCentralManager and
AccessorySetupKit to Support iOS 18 and Earlier Versions"* (January 2025): *"CBCentralManager
permissions and AccessorySetupKit are mutually exclusive in use within an app. … On iOS 18, if you
choose to use AccessorySetupKit, you can no longer scan the old way. You can have both in your app,
and iOS 17 and below will ignore the ASK entries."* Two developers report the same thing from the
other side: with ASK declared, a `CBCentralManager` stays `poweredOff` until an accessory is
authorised, and then scans see only authorised accessories.

What that means for this app, read from its code at `33d2028db`:

- **Every BLE accessory goes through the picker on 18+.** That includes the trainer, heart rate,
  power and CSC, and also the Open Bike Control service `d273f680-…`
  (`packages/sensors/protocol/src/open-bike-control.ts`) for controllers. Each one's service has to be
  in `NSAccessorySetupBluetoothServices`. The issue lists four. The app needs at least five.
- **The plugin's pairing call stops working on 18+.** The app pairs with the plugin's
  `requestDevice` (`apps/mobile/src/ble/transport.ts`), which scans. On 18+ with ASK, that scan finds
  only accessories ASK has already authorised, so the ASK picker has to replace it there. It stays on
  17.
- **"Bluetooth is off" before the first pairing.** The plugin's `initialize` resolves on `poweredOff`
  as well as `poweredOn` (`DeviceManager.swift` §`centralManagerDidUpdateState`, 8.3.0). So with no
  ASK accessory yet, the app would read Bluetooth as off. The transport's availability would have to
  say *"no accessory yet"* on 18+, not *"Bluetooth off"*. Row 2 records what `initialize` and
  `isEnabled` return on a fresh install.
- **Reconnect is unchanged.** The plugin's `getDevices(ids)` is `retrievePeripherals(withIdentifiers:)`
  (`DeviceManager.swift` line 257), the call WWDC24 uses for ASK's identifier. So the plugin should
  connect to an ASK accessory with no native shim. Row 2 measures it.

### 2.4 A relaunch runs no JavaScript

The app uses scenes (`SceneDelegate.swift`, `UIApplicationSceneManifest`), and the web view is the
scene's root view controller. When iOS relaunches an app in the background, UIKit runs the app
delegate and connects no scene. So the web view does not load and no JavaScript runs until the rider
opens the app. The probe records both: `launch` from `didFinishLaunching` and `scene willConnect` from
the scene delegate (§3.2). If that holds on the device, #1763's criterion *"samples resume reaching
the recording store"* can be met during a background relaunch only by native code holding the
samples. D-7 (2026-11-30) ruled that out (*"No native buffer (V4)"*). Otherwise the samples reach the
store only after the rider opens the app. ASK does not change this either way.

## 3. The protocol (owner, at the bike)

### 3.1 Device, sensors and safety

- **A test iPad on iPadOS 26 or later**, with Developer Mode on. The iPad of spike 0044 was on
  iPadOS 18. Updating it gives up the only iPadOS 18 device, and that is the owner's call.
- **An FTMS trainer, a heart-rate strap and a power meter**, plus a CSC sensor if one is to hand.
- ⚠️ **Trainer safety (CLAUDE.md §6).** The probe writes **one** command to a trainer:
  `__ask.requestControl(id)`, an FTMS **Request Control** (op code `0x00`). It takes control and sets
  no resistance, no power target and no grade. It runs only as row 2's step 4, by hand, with the
  rider at the bike. Nothing in either build writes a trainer on its own.

### 3.2 The measurement builds

Both branches are `main` at `a0bece227` plus the probe. Build and install them as the app's own debug
build is installed, with the owner's own Xcode signing (`apps/mobile/RELEASE.md`). **The two builds
share a bundle ID. Delete the app between them**, so neither build inherits the other's
authorisations.

- `apps/mobile/ios/App/App/AccessorySetupProbe.swift`: an `AccessorySetupProbe` plugin. It activates
  an `ASAccessorySession` when the build declares ASK, shows the picker for the four profiles (a
  service-UUID-only descriptor each, with an optional `filter` that uses 26.1's filtered mode and an
  optional `immediate` range), and lists and removes accessories. It also has a **restoring central**:
  a second `CBCentralManager` created with the constant restore identifier
  `dev.openzigs.onyourleft.ask-probe`. That central connects to one armed peripheral, subscribes to
  Heart Rate Measurement (`0x2A37`) natively, implements `willRestoreState`, and re-issues `connect`
  on disconnect. It is re-created in `didFinishLaunching` whenever it is armed or a relaunch names it.
- **The log**, `Library/Application Support/oyl-ask-probe.log`, has one line per event: `launch`
  (with the app state and the launch-option keys, including `UIApplicationLaunchOptionsBluetoothCentralsKey`),
  `scene willConnect`, `plugin load`, `ask event=<n>`, `willRestoreState peripherals=<n>`,
  `didConnect`, `didDisconnect`, and `hr n=<count> appState=<n>` for the first notification after
  every launch and every 30th after that. It holds a count, never a heart rate. JavaScript adds
  `js …` lines.
- `apps/web/src/spike-ask/probe.ts`: `__ask` in Safari Web Inspector: `status()`,
  `pick(kinds, { filter, immediate })`, `remove(id)`, `handoff(id)`, `requestControl(id)`,
  `arm(id)`, `disarm()`, `log()`, `clearLog()`.
- **The control** carries no ASK keys, so it pairs the way the app pairs today. In Web Inspector:
  `await Capacitor.nativePromise('BluetoothLe', 'initialize', {})`, then
  `await Capacitor.nativePromise('BluetoothLe', 'requestDevice', { services: ['0000180d-0000-1000-8000-00805f9b34fb'] })`
  gives the strap's `deviceId`, which is what `__ask.arm(id)` takes.

### 3.3 Order of work

**Row 1, pairing (ASK probe build).** On a fresh install:

1. `await __ask.status()`, which records `askAvailable` and `cbAuthorization`. Then
   `await Capacitor.nativePromise('BluetoothLe', 'initialize', {})` and
   `await Capacitor.nativePromise('BluetoothLe', 'isEnabled', {})` with no accessory authorised yet
   (§2.3).
2. `await __ask.pick(['ftms'])`, then `['hr']`, `['power']` and `['csc']` if there is one. For each,
   record whether the sensor was listed, what the sheet showed (the app's name and image, or the
   sensor's), whether a system Bluetooth pairing step appeared, and any alert. Note any Bluetooth
   permission alert separately.
3. For any kind that was **not** listed: `pick([kind], { filter: true })`, which is iPadOS 26.1+, and
   record the same things. This tells the two pages of §2.2 apart.
4. `await __ask.status()` again, to record the accessories and their `bluetoothIdentifier`s.

**Row 2, hand-off (ASK probe build)**, for each accessory from row 1:

1. `await __ask.handoff(id)`: `initialize`, then `getDevices([id])`, `connect`, `getServices`, and a
   10 s subscription to the first data characteristic. It returns each step's success and the count
   of notifications.
2. Record whether **any** Bluetooth permission alert appeared at any point in rows 1–2.
3. Open the app's own sensor screen. Record what it shows for Bluetooth and for pairing. The app's own
   pairing call is expected to find nothing it was not given by ASK (§2.3).
4. **At the bike, trainer only**: `await __ask.requestControl(trainerId)`. Record `written` and
   `indications` (a success is one indication with the response `0x80 0x00 0x01`).

**Row 3, relaunch, run on BOTH builds**, the ASK probe first and then the control:

1. Pair the strap (ASK picker, or the control's `requestDevice`). Then `await __ask.clearLog()` and
   `await __ask.arm(strapId)`, wear the strap, and confirm `hr n=` lines in `await __ask.log()`.
2. **Termination as #1763 names it.** In Settings, Developer, turn on **Fast App Termination**, which
   DTS describes as exiting apps *"shortly after they background"* to *"simulate 'natural' process
   death"*. Send the app to the background, wait 5 minutes, then open it and read `await __ask.log()`.
   A relaunch shows as a `launch` line with `appState=2` and a centrals key, then `willRestoreState`,
   then `hr n=1 appState=2`. Record whether `scene willConnect` appears before the rider opened the
   app (§2.4).
3. **Force-quit**: arm, swipe the app away in the app switcher, wait 5 minutes, open, read the log.
4. **Control Center Bluetooth toggle**: arm, background the app, turn Bluetooth off in Control
   Center and back on after 30 s, wait 2 minutes, open, read the log.
5. **Airplane Mode toggle**, with Bluetooth set to turn off with it: the same as step 4.
6. Turn Fast App Termination off again and `await __ask.disarm()`.

Each step is one row of §4's row-3 table. **Prove termination before reading the result.** The probe
declares `bluetooth-central` and the armed strap keeps streaming, so iOS may keep the process alive
through Fast App Termination, a Bluetooth toggle or an Airplane Mode toggle, and a run where nothing
ended the process says nothing about relaunch. Read the log after the rider opens the app:

- **A `launch` line with `appState=2` and a centrals key, before the rider opened the app**: relaunched.
- **No such line, but a `launch` line with `appState=0` at the moment the rider opened the app**: the
  process had died, and nothing relaunched it. Write *"did not relaunch"*.
- **No `launch` line at all since the trigger**: the process was never terminated. Write
  *"not terminated, inconclusive"*, not *"did not relaunch"*. Repeat the step, or use a step that
  surely ends the process (force-quit, step 3). `hr n=` lines counting on from before the trigger
  confirm the same thing.

A control run that is *"not terminated, inconclusive"* in step 2 is not *"Does not relaunch"* in §5.

## 4. Results

| Row | Question | Answer | How it was measured | Status |
|---|---|---|---|---|
| **1** | Does `showPicker` list a real FTMS trainer, a heart-rate strap and a power meter? What does the rider see? | **Not yet measured.** On paper, the rider sees a system sheet over the app with the app's own name and image for each match. Whether a service-UUID-only descriptor lists generic sensors is exactly where Apple's two pages disagree (§2.2) | §3.3 row 1, at the bike | ⏳ owner |
| **2** | Given ASK's identifier, can the plugin connect, discover, subscribe and write an FTMS control-point command with no extra prompt? The smallest shim if not? | **Not yet measured.** On paper, yes with no shim: the plugin's `getDevices` is the `retrievePeripherals` call WWDC24 uses. Expected costs on 18+ are in §2.3: `initialize` reads `poweredOff` until the first accessory exists, and the plugin's own `requestDevice` scan finds nothing new | §3.3 row 2, at the bike | ⏳ owner |
| **3** | With a restore identifier, after iOS ends the app, is it relaunched in the background? Does the connection come back and do samples resume? Control Center and Airplane Mode toggles? | **Not yet measured, on either build.** TN3115 read literally says yes for memory termination without ASK; read broadly, only with ASK (§1). Samples are expected to resume **natively** and to reach JavaScript only once a scene connects (§2.4) | §3.3 row 3, on both builds | ⏳ owner |
| **4** | ASK on 18+, CoreBluetooth pairing on 17: can the app do both, and what does it cost? | **Yes, it builds and links for both.** At deployment target 17.0, `AccessorySetupKit` is weak-linked with no setting changed (§2.1 S6), and every ASK call sits behind `#available(iOS 18.0, *)` (26.1 for the filtered picker). **What it costs:** two pairing paths in the transport, an ASK picker on 18+ and the plugin's `requestDevice` on 17, because on 18+ ASK replaces CoreBluetooth scanning (§2.3, DTS). The availability text on 18+ needs *"no accessory yet"* where it says *"Bluetooth off"* today. Five services go in `Info.plist`, plus a placeholder name and company identifier (§2.1 S1–S3). Each sensor is paired separately through the system sheet. Android is untouched. **Not measured:** a launch on iOS 17. The only simulator runtime installed is 26.1, and spike 0044's iPad is on 18 | §2.1 S6 (`otool -l` on Debug-simulator and Release-device builds); the rest from §2.2–2.3 and the code at `33d2028db` | ✅ build; 17 launch not run |
| **5** | App Review and privacy: keys, usage strings, App Privacy, and is `NSBluetoothAlwaysUsageDescription` still needed? | **Four `Info.plist` keys, each non-empty**: `NSAccessorySetupKitSupports` (`Bluetooth`), `NSAccessorySetupBluetoothServices`, `NSAccessorySetupBluetoothNames` and `NSAccessorySetupBluetoothCompanyIdentifiers`. An empty list crashes the app when the session activates (§2.1 S1–S2). **No new usage string.** **`NSBluetoothAlwaysUsageDescription` stays**: iOS 17 pairs through CoreBluetooth and Apple says the key *"is required if your app uses the device's Bluetooth interface"*. On 18+, WWDC24 says no Bluetooth prompt is shown, and row 2 step 2 checks that. **No App Privacy change**: ASK collects nothing the app sends anywhere, and it is not on Apple's required-reason API list. The repository's built-app check passed with the keys (§2.1 S5). For App Review, Apple's one guidance is to start the picker from a user action, which the pairing button already is | §2.1 S1–S5; Apple's pages, §6 | ✅ |

## 5. Recommendation, and the mapping written before the device run

**The issue asks for a recommendation: adopt ASK for iOS 18+, or not.** On the evidence above it is
**not yet**. The case for ASK rests on the broad reading of TN3115 note 5, and the literal reading,
which a DTS engineer shares, needs no ASK for #1763's case. The cost of ASK on 18+ is fixed and paid
in full whatever row 3 shows (§2.3, row 4). **Row 3's control decides it**, so §3.3 runs it.

The mapping, written 2026-12-01 before any device run. *Relaunches* means step 2 of row 3 shows a
background `launch` with `willRestoreState` and `hr n=1` before the rider opens the app. *Does not
relaunch* means the process is proven terminated (§3.3, row 3) and nothing relaunched it. **A step
that shows no `launch` line at all is inconclusive and maps to no row**: repeat it, or fall back to
the force-quit of step 3, before this table is applied.

| Control (no ASK) | ASK build | Rows 1 and 2 | Recommendation |
|---|---|---|---|
| Relaunches | (either) | (either) | **Do not adopt ASK.** #1763 stays on D-7 (the upstream restoration PR). Its device check is met on iOS 26 without ASK. ASK would add only relaunch after a force-quit, which #1763 does not ask for and whose rider copy must not promise. ADR 0003's 2026-11-26 amendment gets a dated entry recording that note 5 did not apply to memory termination on the device measured |
| Does not relaunch | Relaunches | All three kinds listed, hand-off with no shim | **Adopt ASK for iOS 18+.** An ADR supersedes D-7 for iOS pairing: ASK on 18+, today's picker on 17. #1763 is re-scoped to the restore identifier on an ASK-paired central. A pairing issue for the two paths of §2.3 is filed before #1763 |
| Does not relaunch | Relaunches | A kind not listed, or a shim needed | **The owner decides.** ASK is the only route to relaunch on 26, but it cannot carry every sensor without the named gap. §4 states the gap, and #1763 cannot meet its relaunch criterion on 26 for the sensors ASK cannot list |
| Does not relaunch | Does not relaunch | (either) | **Do not adopt ASK.** It buys nothing measured. #1763's device check cannot pass on iOS 26 as written, and its rider copy says so |

**In every row, a background relaunch is expected to restore the link natively and run no JavaScript
until the rider opens the app** (§2.4). If row 3 confirms that, #1763's criterion *"samples resume
reaching the recording store"* needs either a reading taken when the app is next opened or a ruling
on D-7's *"no native buffer"*. That is the owner's call on #15 whatever happens with ASK.

## 6. Sources, all read 2026-12-01

- Apple, *TN3115: Bluetooth State Restoration app relaunch rules*, revised 2025-09-15:
  <https://developer.apple.com/documentation/technotes/tn3115-bluetooth-state-restoration-app-relaunch-rules>
- Apple, *AccessorySetupKit*: <https://developer.apple.com/documentation/accessorysetupkit>, and
  *Discovering and configuring accessories*, `ASDiscoveryDescriptor`, `ASAccessorySession`,
  `ASAccessory.bluetoothIdentifier`, `ASMigrationDisplayItem`, `ASPickerDisplaySettings`,
  `filterDiscoveryResults`, `ASDiscoveredAccessory`, under the same path
- Apple, `NSAccessorySetupKitSupports`, `NSAccessorySetupBluetoothServices`,
  `NSAccessorySetupBluetoothNames`, `NSAccessorySetupBluetoothCompanyIdentifiers` and
  `NSBluetoothAlwaysUsageDescription`, under
  <https://developer.apple.com/documentation/bundleresources/information-property-list>
- Apple, WWDC24 session 10203, *Meet AccessorySetupKit*:
  <https://developer.apple.com/videos/play/wwdc2024/10203/>
- The iOS 27.2 SDK in Xcode 27.2: `AccessorySetupKit.framework/Headers/ASAccessoryEvent.h`,
  `ASErrors.h`, `ASPickerDisplaySettings.h`, `ASPickerDisplayItem.h`, `ASAccessory.h`
- Apple Developer Forums, DTS replies: <https://developer.apple.com/forums/thread/770082> (ASK and
  CoreBluetooth mutually exclusive on 18+, January 2025); <https://developer.apple.com/forums/thread/840468>
  (note 5 and force-quit, Fast App Termination, August 2026); <https://developer.apple.com/forums/thread/842777>
  (migration, August 2026). Developer reports without an Apple reply:
  <https://developer.apple.com/forums/thread/769613>
- `@capacitor-community/bluetooth-le` 8.3.0 as installed: `ios/Sources/BluetoothLe/DeviceManager.swift`
  and `Plugin.swift`
