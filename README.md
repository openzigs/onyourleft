# On Your Left

Free, open-source indoor and outdoor cycling. Bring your outdoor rides indoors: import any route
you have ridden as a GPX, TCX or FIT file and ride it on your smart trainer. The trainer follows
every climb and descent, and a 3D world is built from the map around it, so it looks and feels like
the road you know. Ride tracking, workouts and live Bluetooth Low Energy sensors are in the same
app. On Android, iPhone and iPad, and in Chrome or Edge on your computer.

**Website: [openzigs.com/on-your-left](https://openzigs.com/on-your-left/)**

![The ride screen: a rider on a country road in the 3D world, with live power, cadence, heart rate, gradient, speed and distance, and the climb profile ahead](https://openzigs.com/images/onyourleft/ride-1600.webp)

## What it does

- **Smart-trainer control** over Bluetooth (FTMS trainers, including ERG mode), so you feel every
  climb. In a workout, the trainer holds each target power for you.
- **Live sensors**: power, cadence and heart rate from your Bluetooth sensors, with the gradient
  under your wheels and the climb profile ahead.
- **An open world on real streets**: free ride through streets built from OpenStreetMap data and
  pick your turn at every junction.
- **Ways to ride**: structured workouts you can tailor in length and intensity, a pacer at the
  effort you choose, a ghost of your own best ride, lap races against bots on built-in circuits,
  and Delivery, a parcel round through a town.
- **Routes and ride files**: any route you import becomes a world to ride, drawn on your device.
  There is a route planner, and rides import and export as FIT, GPX or TCX.
- **Your rides stay yours**: no subscription and no account. Rides are kept on your device, and a
  [self-hosted instance](#self-hosting-and-what-free-actually-means) is optional. On an instance you
  can also ride with friends in private rooms and, if you want them, get an AI pacer, AI bots and a
  written analysis of a ride.

## Status

In active development and used on real rides. The newest release, **0.10.0**, is out:

- **Android**: on [Google Play](https://play.google.com/store/apps/details?id=dev.openzigs.onyourleft),
  or as a direct download, the APK on the
  [v0.10.0 GitHub release](https://github.com/openzigs/onyourleft/releases/tag/v0.10.0).
- **iPhone and iPad**, with iOS 17 or later: on the
  [App Store](https://apps.apple.com/app/on-your-left-cycling/id6840628303).

The web app runs [from source](#getting-started). Watch the
[three-minute demo](https://www.youtube.com/watch?v=EaewA53xX7c). What is being worked on is in the
[open epics and issues](https://github.com/openzigs/onyourleft/issues).

Sensors and trainers connect over **Bluetooth Low Energy only**. ANT+ is out of scope permanently —
it is unreachable from any browser, has no iOS path at all, and its Shared Source License forbids
redistributing source containing the network key.

### Which browsers and devices this works on

The web client needs **Web Bluetooth**, which only Chrome-family browsers implement. **Safari and
Firefox do not have it at all** — on any platform, in any version — so the web client **cannot reach
an iPhone**, and Chrome on Linux needs `chrome://flags/#enable-experimental-web-platform-features`.
No browser can record in the background, so the tab has to stay open. On a phone or tablet, use
the Android or iOS app, which reaches Bluetooth without going through a browser.

### Installing the Android app: Google Play or the direct download

The Android app comes two ways: from **[Google Play](https://play.google.com/store/apps/details?id=dev.openzigs.onyourleft)**, and as a
**direct download**, the APK attached to each [GitHub release](https://github.com/openzigs/onyourleft/releases).
The two copies cannot update each other, because each is signed with a different key: Google Play signs its copy with
Google's key. **Moving from one to the other means uninstalling the app first, and uninstalling
deletes the rides on the device.** Export them, or sync them with an instance, before you switch.
The app's About page says which copy you have. Why, and how each is built:
[`apps/mobile/RELEASE.md`](apps/mobile/RELEASE.md) §11.

### Planning a route

The **Routes** page imports a route from a GPX, TCX or FIT file, and **Draw a route** builds one
here: place waypoints in order and the roads between them are worked out for you. A leg you would rather draw
yourself stays a straight line, and the page says which legs are which — a freehand leg's distance
is a lower bound and nothing knows what surface it is.

Two things are worth knowing before you rely on the numbers:

- **Climbing is a computed opinion, and the page says whose.** It names the elevation dataset and
  its resolution, and the figure is summed over a stated, even sampling interval — a route summed
  from unevenly spaced samples reads much steeper than the same road summed properly, which is most
  of why two apps disagree about the same hill. Where the dataset has no height for part of the
  route, the profile shows the gap and says the climbing figure is **at least** that much rather
  than presenting it as a measurement.
- **Every control works from the keyboard.** Waypoints are a list you can select, nudge in four
  directions and delete, not only pins to drag. Clearing asks first, undo covers everything
  including the clear, and a half-drawn route survives closing the tab.

> ⚠️ **The roads between your waypoints are worked out by the routing engine on your own
> instance** (Valhalla, set up as [`docs/operating-an-instance.md`](docs/operating-an-instance.md)
> describes). With no instance, or one with no engine, every leg is a straight line, and the page
> says so rather than looking broken.

### Bringing your history in, and taking it out

The **Files** page imports FIT, GPX and TCX files and exports any ride on this device in the same
three formats. Choose as many files at once as you like, or point it at a **whole folder** and it
reads everything inside — an unzipped platform export is the case it is built for.

What to expect from a bulk import:

- **Every file is reported by name**, as imported, already here, or not imported with the reason.
  One file that cannot be read never stops the rest of the batch.
- **An archive contains things that are not rides** — a summary spreadsheet, media — and each of
  those is listed as not imported rather than silently skipped.
- **Compressed rides are opened for you** (`.fit.gz`, `.gpx.gz` and `.tcx.gz`). A `.zip` is not:
  unzip it first, then choose the files or the folder from it.
- **The same file imported twice does not become two rides.** A ride is recognised by the SHA-256 of
  the file's bytes — of the file inside, for a compressed one — so re-importing an archive you have
  already brought in is safe.
- **Cancelling stops the import; it does not undo it.** Whatever had already been imported stays.
- Importing needs `crypto.subtle`, which browsers only provide over `https` or on `localhost`. Open
  the app from a file and the page will say so rather than offering a control that cannot work.

**A ride can be saved as two kinds of file, and only one of them is trimmed by your privacy zones.**

- **Export** and **Export everything** give you **your own full copy**. It contains your real track,
  coordinate for coordinate, inside your privacy zones too: it is your own copy of your own data.
  **Export everything** also holds the centres of your privacy zones, so keep what it saves to
  yourself. FIT carries the most. Each format leaves something out. Choose one under **Export** and
  the page says what.
- **The copy for another service**, saved by the button beside **Export** on a ride's page, leaves
  out the parts inside your privacy zones. If you have a zone, it also leaves out the part of the
  ride before the first recorded position and after the last. With no privacy zone nothing is taken
  out, and it contains your whole track.

So give another service the second kind, not a file from **Export**. A route you save from the
**Routes** page is the whole route, and your privacy zones do not trim it.

### If the tab closes mid-ride

A tab that has to stay open for four hours will sometimes be closed by accident, discarded by the
browser under memory pressure, or lost to a sleeping laptop. So the ride is written to local storage
**as it happens**.

The next time you open the ride screen it lists the rides this device is still holding and offers
each one back: **continue** it, **save** what there is to your activities, or **discard** it. A ride
you had already finished is offered save and discard but not continue — a finished ride still on the
device is one whose save failed, and you ended it on purpose.

The length each is offered with is *"up to"* a figure, and that wording is doing work: it is the
time from the start of the ride to its last checkpoint, read from one small indexed row rather than
by decoding every second, so a recording with a hole in it recovers a little less than it says.

> **At most eight seconds of a ride can be lost to a crash.**

That is the whole guarantee, and it is a number rather than a reassurance: five seconds between
checkpoints, two seconds during which a sensor reading may still arrive for a second already past,
and the one second currently being recorded. A ride being recorded exists only on the device, so
there is no backup, no re-upload and no support ticket — that copy is the only copy in existence,
and everything else about the recorder follows from that.

That bound is about a crash, and a crash is not the only way to lose a second. If the device's
clock is corrected **backwards** mid-ride — an NTP step, or a laptop waking with the wrong time —
the ride loses roughly the seconds the clock rewinds, because readings stamped with the corrected
time land behind seconds already recorded and are dropped rather than overwriting them. That is what
keeps the recording in order, and the client counts both the steps and the samples they cost rather
than passing over them.

Two things the recovered ride keeps that a naive one would not: a sensor dropout comes back as
**missing data**, never as zeroes, and a pause comes back as a **pause** rather than as a dropout
that happens to look like one. If the device runs out of storage mid-ride the recording does not
stop — it keeps going in memory, keeps everything already written, and says so.

### What the numbers on the Analysis page mean

The **Analysis** page shows two things, and they are honest about what they are not.

**Time in zone** splits one ride's power and heart rate into training zones derived from a single
threshold. Every zone is a labelled row carrying its name, its range, the time spent in it and its
share, so nothing on the page is carried by colour alone. Two rules are stated on the page rather
than assumed: a reading exactly on a boundary belongs to the zone that *starts* there, and a second
the sensor never reported is in **no zone at all** rather than in the bottom one — a dead strap is
not an hour of recovery riding. The shares are of the time the sensor actually reported, and where
that is less than the ride's moving time the page says so and by how much.

Until you set your own threshold the page uses an assumed one, and it says the word "assumed" every
time. Zones from a guessed threshold are the right shape and the wrong numbers.

**Ride load** is one number for how hard a ride was: an hour at your threshold is 100, two hours at
threshold is 200, and an easy hour is much less than half of a hard one. It comes from your power
trace where you have one and from your heart rate where you do not, and the page says **which** —
the two share a scale without being the same measurement, so a power-derived 82 and a heart-rate-derived
79 are not directly comparable. A ride that lost part of its trace is scored on the part it kept,
and the page says how much that was rather than quietly counting the silence as zero watts.

**Your thresholds** are two numbers you can set on that page, and everything above is derived from
them. Until you set one, the page uses an assumed default and says the word "assumed" every time.
Clearing a box puts it back to the default. Neither number is sent anywhere.

**Fitness and fatigue** smooth that load two ways — over about six weeks and over about one — and
the gap between them is your **freshness**. The page says which way each is moving and by how much
over the last week, in words as well as on the chart. It does **not** tell you whether that is good:
fatigue rises because you trained, and three numbers are not enough to say more than that.

Two things it is honest about. Both averages start from zero on the day of your first ride, because
this device has no record of what you did before it — so the first few weeks are climbing out of
nothing rather than describing your training, and the page says so while that is true. And a ride
imported before this device measured load is not silently counted as a rest day: the page says how
many there are and offers to measure them, once.

**Duration personal bests** are the best average power you have held for each length of time,
anywhere in any ride on this device. A window is never bridged across a gap in the recording and
never spans two rides, so a best is always something you actually rode in one go — a ride with a
dropout in the middle contributes no long efforts rather than a made-up one. These are **not
segment bests**: "my best 20 minutes" and "my best on Box Hill" are different objects, and this
device does not hold the second kind yet.

### Riding in miles

**Settings** holds one switch: kilometres or miles. It covers distance, speed, climbing and weight
together — there is no way to have miles for distance and metres for climbing, and that is a
deliberate trade rather than an oversight. The current choice is always shown selected, because the
one thing worse than metric-only is a locale guess that silently reports every number in units you
do not use.

It changes how numbers are **shown** and nothing else. Every ride stays recorded exactly as it was —
in metres and metres per second, which is what the files on your device contain — and a FIT, GPX or
TCX file you export is unaffected, because those formats have their own unit rules and another
program reads them. The choice is stored with you rather than with the browser, so it travels in an
account export and comes back with it.

Which platform, in which phase, with which capabilities — and which of those gaps are **permanent**
rather than pending: [`docs/adr/0003-platform-support-matrix.md`](docs/adr/0003-platform-support-matrix.md).

## Technology

TypeScript on Node, in a pnpm workspace: a React web client, its Android shell and the
self-hostable instance server under `apps/`, and reusable leaf
packages — domain types, FIT/GPX/TCX codec, BLE sensor layer, physics model, local store — under
`packages/`.

The layout and the boundaries between components: [`docs/architecture.md`](docs/architecture.md).
The choices, and what was rejected: [`docs/adr/0005-tech-stack.md`](docs/adr/0005-tech-stack.md).

## Getting started

Needs Node 26 and pnpm 11. Both are pinned by the repository — `.nvmrc` for Node, the
`packageManager` field for pnpm — so neither is a choice you have to make.

```bash
nvm install && nvm use        # or any version manager; `node --version` must report v26
npm install --global --ignore-scripts corepack@0.36.0   # Node 26 ships no corepack
corepack enable pnpm
pnpm install --frozen-lockfile

pnpm --filter @onyourleft/web run dev   # the browser client on http://localhost:5173
pnpm run test                           # every package, run once
pnpm run lint && pnpm run typecheck && pnpm run build
```

The repository's own rules — licence headers, the licence boundary, ADR numbering, the environment
template — are checked by scripts that need no toolchain at all:

```bash
pnpm run check:repo           # or run each script under scripts/ directly with bash
```

[`docs/agents/commands.md`](docs/agents/commands.md) (section 4a of the agent instructions, whose
index is `CLAUDE.md`) is the complete and current list of commands, and
[`docs/agents/project-state.md`](docs/agents/project-state.md) (section 4b) says which do not exist
yet and why.

## Licence

Two licences, split along a deliberate boundary:

| What | Licence |
|---|---|
| The application — instance server, web app, deployed product | [`AGPL-3.0-or-later`](LICENSE) |
| Reusable leaf packages — domain types, FIT/GPX/TCX codec, BLE sensor layer | [`Apache-2.0`](LICENSES/Apache-2.0.txt) |

The AGPL parts also carry a GNU AGPL §7 **additional permission** — in [`COPYRIGHT`](COPYRIGHT) — to
convey store builds through the Apple App Store and Google Play. The source stays AGPL;
[ADR 0025](docs/adr/0025-app-store-additional-permission.md) says why it exists and what it does not do.

Anything not explicitly marked Apache-2.0 is AGPL-3.0-or-later.

The boundary is **structural**: everything under `packages/` is Apache-2.0 and everything under
`apps/` is AGPL-3.0-or-later, without exception. Which directory your change lands in decides its
licence, so the rule is checkable by path rather than by reading manifests — and a GPL or AGPL
dependency anywhere under `packages/` fails CI.

The AGPL means **nobody can run a closed hosted fork of this service** — including us. Anyone
running a modified instance owes its users the source. The permissive leaf packages mean the parts
worth reusing (a FIT codec, a BLE sensor abstraction) can be adopted by anyone, and carry an express
patent grant.

Reasoning, and what the choice forecloses: [`docs/adr/0001-licence.md`](docs/adr/0001-licence.md).

The name, the logo and the icon are trademarks, which no code or art licence here grants: forks are
welcome, and must not pass themselves off as On Your Left. [`TRADEMARKS.md`](TRADEMARKS.md) says what
is fine ("based on On Your Left") and what is not.

## Privacy

There is no analytics and no account you need, and the app sends no ride, heart rate or position
anywhere except to an instance you choose to sign in to — which is checkable rather than a promise,
because the whole thing is here.

It does fetch map data from the project's own tile host, `tiles.openzigs.com`: the map around where
you ride, the route's tiles in the realistic world, the heights along a route you draw, and, in an
open-world ride, the map block by block, which lets the host see requests that follow where you go.
Cloudflare, which serves it, keeps each request's IP address, time and device or browser type for up
to 7 days, visible to the project's Cloudflare account, which does not use or share it. You can turn
map tiles off in Settings, and then no request is made.

The published policy is [`docs/privacy-policy.md`](docs/privacy-policy.md). It is the one the Android
app links to from its About page and the one the Play listing points at; `apps/web/src/privacy/policy.ts`
is where that URL is written down, once.

## Self-hosting, and what "free" actually means

Self-hosting is a first-class, supported goal, not an afterthought — the architecture is one small
self-hostable instance rather than a single central service.

**"Free" means free to you. It is not free to run, and the size of that bill is written down rather
than waved at.** Phase 1 has no server and no hosting bill at all. Once there is one, the whole
modelled bill at 10,000 monthly active riders is about **$28 a month fully loaded** — $27.26 of it
infrastructure and the rest a domain name — which is a few cents per rider per year, of which
roughly six-sevenths is one small virtual machine. Self-hosting your own is about €21 a month at
the reference size and somebody's evenings.

Nobody in this space is funded by hosting being cheap. Hosting being cheap is what makes small
donations *sufficient*, which is a different and better claim.

Every figure, where it came from, and which of them are guesses:
[`docs/cost-model.md`](docs/cost-model.md).

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Commits are signed off under the DCO; there is no CLA, and
you keep your copyright.

## Relationship to other cycling apps

This project is not affiliated with, endorsed by, or derived from Strava or Zwift. It does not use
their APIs, code, assets or data, and it reimplements product concepts independently. You can bring
your own history in via standard FIT, GPX and TCX file import.
