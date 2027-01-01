# The App Store listing and the review notes

[#1780](https://github.com/openzigs/onyourleft/issues/1780). What the owner pastes into App Store
Connect for the first iOS submission, word for word. [`RELEASE.md`](RELEASE.md) §15 is the rest of
the submission: what is entered where, the screenshots, the questionnaires and what each rests on.

⚠️ **Paste from this file, never type a field by hand.** `src/ios/app-store-listing.test.ts` reads
every fenced block below and fails when a field is over Apple's limit, when the description stops
linking the source code (ADR 0025 D-7), when a load-metric trademark, a word of ADR 0048 D-12's
list, a name ADR 0048 D-13 lists, a competitor's name or another mobile platform appears, when an
Apple mark breaks Apple's naming rules, when the review notes stop naming every key of
`UIBackgroundModes` in `ios/App/App/Info.plist`, or when a control the notes quote by name stops
being on the screen they send the reviewer to. A field changed in App Store Connect and not here is
a field nobody reviewed.

⚠️ **The iOS app hides what does not work there yet** (the owner's ruling of 2026-12-01 on
[#15](https://github.com/openzigs/onyourleft/issues/15); `apps/web/src/shell/offered.ts`): the side
camera and the picture sent to the rider's own computer (#1769 to #1771, #1774), and an instance
with everything that needs one, AI analysis included (#1772, #1773). So no field names either, and
with no instance the app creates no account, which leaves account deletion (5.1.1(v), #906) out of
the notes. The test fails if a field names an instance or a camera while iOS hides them, and if iOS
offers an instance again while the notes do not send the reviewer to *Delete my account on this
instance*.

The wording checklist of `RELEASE.md` §4 still applies, and a person reads it: the test finds words,
not claims.

## The listing

### Name

```text
On Your Left — Cycling
```

The app record in App Store Connect was created under this name, and App Store Connect has used it since the first
TestFlight upload (0.9.0 (301), 2026-12-01). The owner chose on 2026-12-01 to keep it rather than claim the bare
*On Your Left* from Apple. The name under the icon on the device is the app's own `CFBundleDisplayName`, and this
field does not change it.

### Subtitle

```text
Open-source indoor cycling
```

### Promotional Text

```text
Ride the routes you know on your smart trainer, in a 3D world drawn from the map. Your rides are kept on your device, and the source code is open.
```

### Description

```text
On Your Left is an open-source cycling app for your smart trainer and your Bluetooth sensors. Bring the roads you ride outside indoors: import a route as a GPX, TCX or FIT file and ride it on your trainer, which follows every climb and descent while a 3D world is drawn from the map around you.

WHAT IT DOES
- Ten famous US roads built in, from a lap of Central Park to the climb of Mount Lemmon.
- Smart-trainer control over Bluetooth: the trainer sets the resistance for each climb, and holds each target power in a workout.
- Live readings from your Bluetooth power meter, cadence sensor and heart-rate strap, with the gradient under your wheels and the climb profile ahead.
- An open world on real streets, built from OpenStreetMap data, where you choose your turn at every junction.
- Structured workouts you can tailor in length and intensity, a pacer at the effort you choose, a ghost of your own best ride, lap races against bots on built-in circuits, and Delivery, a parcel round through a town.
- A route planner, and rides that import and export as GPX, TCX or FIT files.

YOUR RIDES STAY YOURS
There is no account to make and no subscription. Your rides are kept on this device, and they leave it only when you export them yourself.

WHAT YOU NEED
A smart trainer or sensors that use Bluetooth Low Energy; trainer control needs a trainer that supports the Fitness Machine Service. With nothing paired you can still preview a route you have drawn or imported, at a steady power you choose. Runs on iPhone and iPad.

SOURCE CODE
On Your Left is free software. The source code, and the licence this copy is offered under, are at https://github.com/openzigs/onyourleft
```

### What's New

For 0.11.0. Each version has its own text, so replace it for the next one.

```text
EXPORTS THAT SAVE A FILE
Exports now save a real file in the folder you choose, and the app says "Saved" only when the file is there. Export everything makes one .zip file. Earlier versions could say an export was saved when it was not, so if you exported before, check that you can find the file.

EASIER PAUSES ON HILLS
Press Pause on a climb in the trainer game and the trainer eases to a flat road. Press Resume and the hill comes back gradually.

YOUR RIDER AND YOUR BIKE
Ride a new road bike in the realistic world, in green and white, carbon black or white. Settings now shows your rider, kit and bike as you choose them.

PEOPLE BESIDE THE ROAD
The people you pass in the realistic world look and move more naturally. Some turn to watch you, and some wave, clap or cheer.

A PACER OR A GROUP
Choose to ride against a pacer or with a group before you press Ride. The app remembers your pacer for next time, and says why when a ride offers neither.

A RIDE'S FILE FOR ANOTHER SITE
A new button on each ride saves its file and opens another cycling site's upload page. You choose the file there. The app sends nothing itself.

Files that end in .fit.gz, .gpx.gz or .tcx.gz now open on the Files screen, with no need to unpack them first.
```

### Keywords

```text
cycling,bike,trainer,indoor,workout,power,cadence,heart rate,GPX,routes,smart trainer,ride,ERG
```

### Support URL

```text
https://github.com/openzigs/onyourleft/issues
```

### Marketing URL

```text
https://openzigs.com/on-your-left/
```

### Privacy Policy URL

```text
https://github.com/openzigs/onyourleft/blob/main/docs/privacy-policy.md
```

### Copyright

```text
2026 The On Your Left contributors
```

## The review notes

App Store Connect, the version page, **App Review Information**, **Notes**. Apple's limit is 4000
bytes, so the notes are plain ASCII.

### Review Notes

```text
ABOUT THE APP
On Your Left controls Bluetooth smart trainers and reads Bluetooth cycling sensors (power, cadence, heart rate) through CoreBluetooth, records rides on the device, and draws a 3D world along the route. It needs no account, and its source code is public.
Each sensor is paired from the app's own list of nearby devices, opened only when the rider presses a pairing button on "More" > "Devices".

SIGN-IN
Nothing in the app needs a sign-in, and the app has no sign-up or sign-in anywhere: it creates no account. Rides, routes and workouts are kept on the device.

WITHOUT A TRAINER OR SENSORS
1. "Routes" > "Draw a route on this device": press "Add a waypoint", move the map, press "Add a waypoint" again, type a name and press "Save to your routes".
2. "Ride" > "Choose a route" (under "Ride a route"), and choose the route you saved.
3. Under "Preview without a trainer", set a power and press the Preview button: the route is ridden in the 3D world at that steady power, with nothing paired. A preview is not recorded.

BACKGROUND MODES (UIBackgroundModes)
bluetooth-central
Feature: ride recording. While a ride the rider started is recording, the app keeps receiving power, cadence and heart-rate readings from the paired sensors when the screen locks, so the recorded ride has no gap. With no ride recording, the app does not use Bluetooth in the background.
Start: pair a sensor on "More" > "Devices", then "Ride" > "Start recording". In the trainer game, the Ride button above the chosen route starts it.
Stop: "Stop", then "Save ride" or "Discard ride". In the trainer game: "End ride", then "Save ride" or "Discard ride".

TRAINER CONTROL RUNS ONLY IN THE FOREGROUND
The app sets a trainer's resistance or target power only while it is on screen. When it goes to the background, it sends the trainer no command until the rider comes back to it.
```
