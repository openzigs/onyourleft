# On Your Left — privacy policy

**Last updated: 2027-01-02.** This is the policy for the On Your Left Android app
(`dev.openzigs.onyourleft`), for the iOS app for iPhone and iPad (the same identifier), and for the
web client they are built from, including the copy this project offers as a web page. It is the policy linked from the app's About page and from its
Google Play and App Store listings.

## The short version

There is no account unless you connect the app to an instance, and the app contains no analytics.
**Your rides stay on your device.** To draw a
map, the app asks our tile server for the map around where you rode. In the realistic world, which
the trainer game draws unless you choose the standard one, it also asks once for the map along a
route you choose or save, so the game can place towns where the map has them. It sends no ride data.
**Cloudflare, which runs the tile server for us, keeps a record of each map request — your IP
address, the time, and your device or browser type, not which part of the map — that our Cloudflare
account can see for up to 7 days**, as part of the standard traffic analytics it keeps for every
site it serves. One exception: when you draw a route that follows roads and no instance of yours
works it out, the record also shows which large squares of the map the route crosses, each about 28
by 22 km in the United States. We do not use that record or share
it, and it is not linked to your rides or to any account. You can turn map tiles off in Settings,
and then no request is made and there is nothing to record. Apart from that map request,
**on its own the app uploads nothing** — not a ride, not a heart rate, not a position, not a crash
report, not a page view.

**If you use the app as a web page**, at this project's own address, the page itself comes from
Cloudflare, which hosts it for us. As with any web page, the host sees your IP address, the time, your
browser type and which of the app's files your browser asked for. Some of those files show what you do
in the app, such as which built-in route you ride. Your recorded rides, your heart rate and where you
are are never sent to it. Your rides are kept in that browser, and we have no copy. See **The app as a
web page** below.

**If you connect the app to an instance.** An instance is a server that lets riders ride together.
You choose whether to connect, and to which one: nothing is sent to any instance until you choose
it — by typing its address, or, where the app offers it, by picking it from a list that names it —
and press *Connect*. Connecting sends this device's public key, the name other riders will
see if you type one, and — as with any server — your internet address and your device or browser
type. Nothing else of yours unless you **make or join a private room** — a group ride or a race
with people you share a code with: then the route you choose for a room you make, your power and
cadence while you ride in one, your declared weight once as you join, and a race's result go to that
instance. It sends no ride and no heart rate to an instance unless you do one of three things. If
you **sync** with it, your
rides — whole, their positions and heart rate included — and what goes with them are sent to that
instance, sealed on this device so that only that instance can read them, when you press *Sync now*
on the Instance screen. If you ask it for an analysis of a ride, that ride's numbers are sent, heart
rate included. If you switch on re-plans during a ride, a summary of each block you ride is sent,
heart rate included, with the heart rates you chose for the workout and in your workout goals. It is
all described under **An instance you connect to** below, class by
class.

**If you connect to the project's hosted instance.** The project runs one instance itself, operated
by Zylos Labs LLC, on a rented server in the United States, for riders who do not run their own. It
is in a beta: by invitation only, for adults in the United States, and not offered in the European
Union or the United Kingdom. **The project runs it, and the project can read what you sync to it**:
sealing keeps your rides from anybody on the way, not from the server's operator, and on that server
the operator is us. We read it only to run the service you asked for, to answer your own request, or
where the law requires it. We never sell it, never use it for advertising and never train an AI
model on it. Before your first sync it asks for your separate consent to keeping your health data,
and a few companies run the service for us, each receiving only what it needs. It is all described
under **The project's hosted instance** below, and how it treats your health data on its own
[Consumer Health Data page](hosted/consumer-health-data.md).

That is not a promise about our intentions. It is a property of the software: the code this project
writes contains exactly **four** network calls, and each can do only the one thing described below —
a picture to a computer of your own; a direct link between your tablet and a second phone you
paired with it; talking to an instance you chose to connect to — signing in, a private room, what you sync, an analysis or a re-plan you ask it for, and
the side camera's pictures if you switch that on; and, unless you choose the standard world, reading the map along a route you choose or
save. The whole thing is [open source](https://github.com/openzigs/onyourleft), so you can
check that rather than take our word for it.

**The one thing you can switch on: a picture sent to a computer of your own.** If you use the
camera, you can enter the address of a computer on your own network — one you run, with a model
server you installed on it — and switch it on. The app then sends one picture from the camera to
that address, and only when you press the button that sends it. If you also switch on sending a
side camera's pictures there — a second switch, off to begin with — every picture the side camera
takes while it films goes there instead of being looked at on the tablet. Nothing is set up to
begin with, and nothing is sent until you have entered an address and switched it on. It is
described under **Pictures sent to your own computer** below.

⚠️ **That computer is yours, not ours.** It is not an On Your Left service, not an account, and not
an instance ([#7](https://github.com/openzigs/onyourleft/issues/7)) — instances are described
separately below. We never see the picture, and we cannot see what your computer does with it.

**The second thing you can switch on: the side camera's pictures sent to your instance.** If you are
signed in to an instance, you can switch on sending the side camera's pictures there instead of
having the tablet look at them. They are sealed on the tablet first, so that only your instance can
open them, and your instance does not keep them. A second switch under it, also off to begin with,
lets your instance send them on to a hosted service that you hold your own key for, which the app
names to you before you agree. No picture is sent to any instance, or to any service, unless you
have switched this on. It is described under **Side-camera pictures sent to your instance** below.

**The third thing you can agree to: your instance sending a ride to a service you hold your own
key for.** If you are signed in to an instance, you can store your own key for a hosted model
service on it, and then agree to that service by its address. Your instance then sends a ride's
numbers there when you ask it for a write-up by that service, with the parts of your history the
model looks up, masked first. A ride analysis never sends it a picture. Nothing is set up to begin
with, and nothing is sent until you have stored a key and agreed. On an instance you run yourself or
on anybody else's, the operator's key is never used for you. **The project's hosted instance is the
exception**: there the project's own key is used for a new account's free write-ups and, if a paid
plan ever opens, for a paying rider's write-ups, each only after you agree to the service it names
(see **The project's hosted instance** below), and, since
[#4004](https://github.com/openzigs/onyourleft/issues/4004), for some minutes a month of the AI
pacer and the AI bots, each only after you agree to that service and then to the pacer or the bots
themselves. Nothing else uses it: not a picture and not a re-plan. It is described under
**Questions your instance sends to a service you agreed to** below.

**The fourth thing you can switch on: re-plans during a ride.** If you are signed in to an instance,
have set your own threshold power and threshold heart rate, and choose a workout on the Ride screen,
you can switch on *Re-plan during the ride* for that ride.
While it is on, as each block begins, and never more often than every 3 minutes, this device sends
your instance a summary of each block you have ridden so far — never a second-by-second recording,
and never where you are — sealed so that only your instance can open it, with the workout's blocks
and your workout goals, the heart rates you chose included. A model on your instance's own machine or its own private network
may suggest one change to the blocks you have not ridden yet. It is not sent on to a hosted
service: this app never asks one for a re-plan. It is off at the start of every ride, and nothing
is sent until you switch it on for that ride. A heart-rate hold on its own sends nothing anywhere:
it runs on this device. It is described under **Block summaries sent to your instance during a
ride** below.

**The fifth thing you can agree to: AI bots in a lap race.** If you are signed in to an instance
whose operator lets you use its own local model, the lap race's setup offers *AI bots*. Switched on,
it asks you to agree first, naming your instance and the address of its model. Once you agree, during
each race you choose it for, about once a second this device sends your instance the race as it stands
— each bot's place, gaps, energy and move, and your place, who is just ahead of you, your gaps to
the racers either side of you and to each bot, whether you are drafting, and your watts per
kilogram — and the road ahead of the leading bot as grades and distances along it (the next climb
and descent, and the climbing left in the lap), sealed so that only your instance can open it. Never where you are, a date, a name or a
number of watts. Your instance asks its own model which move each bot makes, keeps none of it, and
sends none of it to a hosted service — except on the project's hosted instance, which has no model
of its own and asks the AI service it names, on its own key, as **The project's hosted instance**
below says. This device keeps the race's moves and your place and power at
every moment of the race with the ride, so the race can be replayed; that record stays on this
device. You can withdraw your agreement on the same screen, and a race without it, or without an
instance, is the usual race against the app's own bots, which sends nothing anywhere.

The other exception is a map, and it is described under **What leaves the device** below: when a
ride with a GPS track is shown on a map, the map library the app uses requests map tiles from
`tiles.openzigs.com`, which is where this project keeps its basemap. That is a request the map
library makes, not this app's code, and it is **on by default** — it carries no account, cookie or
identifier of ours, but the host sees your IP address and roughly which area you are looking at
while it answers. And **in the realistic world, which is the game's default**, choosing or saving a route makes this
app's own code request that route's map tiles from the same host, once for that route, to place
towns in the game. **Drawing a route** in the route planner, or redrawing part of one, requests the
heights of the ground along the line from the same host, so the route has its climbs, and, when no
instance of yours routes it, the squares of a routing map the line crosses, so it can follow roads. **An open-world ride** reads the map from the same host as you ride, block by
block, so for as long as it goes on the host sees requests that follow where you ride (see below). The record Cloudflare keeps afterwards — your IP address, the time, and your
device or browser type, not which part of the map — our Cloudflare account can see for up to 7 days. One exception: when you draw a route that follows
roads and no instance of yours works it out, the record also shows which large squares of the map the
route crosses, each about 28 by 22 km in the United States. **You can turn it off**: Settings → *Ride map* → *Use map tiles for ride maps and the realistic world’s towns*. With it off the app
requests nothing from `tiles.openzigs.com`, still draws your route on a plain background, and draws
the realistic world's towns the way it always has, without map data.

## What the app holds, and where

All of it is in the app's own storage on your device (IndexedDB), and none of it leaves except by
your own action:

| What | Where it comes from |
| --- | --- |
| Rides — time, power, cadence, speed, distance, heart rate, and position where a ride has one | the Bluetooth sensors and trainer you pair, files you import, and the streets an open-world ride takes on the game's map |
| Health and fitness data — heart rate, power, cadence | a Bluetooth heart-rate strap, power meter or smart trainer |
| Routes, segments, efforts and workouts | drawn in the app, or imported from a file you choose |
| A threshold power and a unit preference | typed by you in Settings |
| Your rider's kit colour and your bicycle's paint | chosen by you in Settings, kept with your rides on this device, and in the account export |
| Your list of words to mask before anything is sent to a hosted model — a street, a town, a name | typed by you in Settings; kept with your rides on this device, not put in the account export, and *Erase everything* removes it |
| The map blocks your open-world rides read whole, with the names of their streets and when you last rode through each, up to 256 for each rider | read from the map host as you ride an open-world ride (see *An open-world ride* under **What leaves the device**); kept on this device, not put in the account export, not synced, not sent to an instance, and *Erase everything* removes them |
| Whether the app is shown light or dark, if you chose one | chosen by you in Settings, and kept in this device's browser storage; *Erase everything* removes it |
| A signing keypair, used to sign your own activity records | generated on the device the first time it is needed |
| The address of an instance you connected to, the account id it gave you, and this device's sign-in to it (a session token) | kept in this device's browser storage when you press *Connect*; never put in an export; *Disconnect* and *Erase everything* remove it |
| Pictures from the camera — only the ones you chose to keep | the camera, if you turn it on and then turn on "keep the pictures from this ride" for that ride; or a side camera's picture you saved by pressing *Save snapshot*, kept with the ride it was taken in. Otherwise a picture is thrown away as soon as it has been looked at |
| The address and model name of your own computer, if you set one up | typed by you on the Camera page, and kept in this device's browser storage |
| The last power target each trainer you rode on confirmed, when it confirmed it, and which trainer that was — on Android, the trainer's Bluetooth address; at most eight trainers | kept in this device's browser storage when a trainer confirms a target, so that reloading the app mid-ride does not refuse a first block far under the trainer's minimum. Trusted for 30 minutes after it was confirmed; kept until a later target overwrites it or *Erase everything* removes it. It never leaves the device and is never put in an export |
| In the Android and iOS apps, the sensors, trainer and steering controller you paired — for each, which device it is (its Bluetooth address), the name it gave itself, and what you paired it as (trainer, heart rate, power, speed and cadence, or steering controller); at most eight | kept in this device's browser storage when a device pairs, so that the app can reconnect to it by itself when it opens or when a link drops, with no list to choose from again. Nothing the device measured is kept with it. *Forget* on the Devices screen removes that device, and *Erase everything* removes them all. It never leaves the device: it is never sent to an instance and never put in an export |
| Where you were in the side camera's picture — a handful of positions, not a picture — from your last session whose check found the camera where it was the time before (or your first session), and whether that check passed | worked out on the tablet from the side-camera phone's pictures, so the next session can check the camera is in the same place |
| What the side camera's report said about a ride — a few sentences, such as "your upper body was possibly lower late in the session than early in it", with no picture, no positions and no numbers | written on the tablet when a side-camera session ends, from the positions it kept in memory, and saved with the ride that session filmed so you can read it on that ride's page |
| How much your position changed between the start and the end of a side-camera session — for each of your upper body, knee, elbow, head and where you sat on the saddle, how far it moved between the first and last third of the session (a difference only, never where it was), how many pictures found you, found nobody or could not be read, and whether your tablet or your own computer worked the positions out. No picture, no positions, and nothing tied to a moment in the ride. Kept only when the session was long enough to compare, and only from positions that could be a person on a bicycle | worked out on the tablet when a side-camera session ends, from the same numbers as that ride's report, and saved with the report on the ride that session filmed. It goes with the ride when you delete it, is in the account export, and *Erase everything* removes it |

The private half of the signing key is a non-extractable key held by the browser or WebView: the app
itself cannot read it, cannot copy it, and cannot send it anywhere. Its public half travels only
inside a file you export.

**The app asks Android not to back any of it up.** The Android app tells Android not to back up
its data to your Google account and not to copy it to a new phone when you set one up
([#1451](https://github.com/openzigs/onyourleft/issues/1451)). A phone maker's own transfer tool
works outside the app, and the app cannot control what it copies. To move your rides to a new device,
use **Files → Take everything with you** on this one, and import the ride files it gives you with
**Files → Import** on the new one. In the Android and iOS apps this is one .zip file. Open it first,
then import the ride files inside it.

**Nothing here is linked to an identity unless you connect to an instance.** The app never asks for
a phone number or a date of birth, and it has no field to put one in. It asks for an email address
in one place only, and only if you choose to give one: a recovery address for your account on an
instance, on the Instance screen once you are connected (below). The one name it asks for is
optional, and only when you connect to an instance: the name other riders will see there. It is
sent to that instance and is not kept on this device.

## Location

A ride can carry positions, and a route is a line on a map, so the app holds location data on your
device. **A ride's positions leave the device only if you sync your rides with an instance you
connected to** (see **An instance you connect to**), and then only to that instance, sealed on this
device so that nothing on the way can read them; the instance shows them to nobody else. Nothing is
synced until you press *Sync now*. Otherwise they are never transmitted — not to us and not to
anybody else. **A route
is sent only if you make a private room on it** (see **An instance you connect to**), to the instance
running the room and the riders you share its code with, and a route that starts, ends or passes
inside one of your privacy zones is refused before anything is sent. The one
thing that says anything about where you rode is the map's tile request, described under **What
leaves the device**: the tiles asked for say roughly where you rode, and the host sees that while it
answers the request. What Cloudflare keeps afterwards is your IP address, the time, and your device
or browser type, not which part of the map, and our Cloudflare account can see it for up to 7 days.
One exception: when you draw a route that follows roads and no instance of yours works it out, the
record also shows which large squares of the map the route crosses, each about 28 by 22 km in the
United States.
An IP address says roughly which country or network you are on, not where you rode. You can turn map
tiles off.

Three things worth being precise about:

- **The app does not read your device's location.** It requests no GPS fix. Positions arrive from
  files you import, from routes you draw, and from an open-world ride, which saves the streets of the
  game's map you rode as that ride's track: private by default, and trimmed by your privacy zones
  wherever it is shared, like any other.
- **The Android location permissions are for Bluetooth, not for you.** Android 11 and earlier would
  not let an app scan for Bluetooth devices at all without a location permission, so the app declares
  `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` bounded at API 30. On Android 12 and later they
  are not requested and grant nothing. The Bluetooth scan permission itself asserts
  `neverForLocation`, which tells Android the scan is not a way of working out where you are.
- **Privacy zones are a publishing tool, not a storage one.** When a ride is shared or exported for
  sharing, points inside a zone you set are trimmed from the copy. Your own view of your own ride is
  never trimmed — it is your data.

## What leaves the device

Only these, and only when you do them. Everything below that the app sends travels **encrypted on
the way** — `https://`, `wss://`, or an encrypted WebRTC link — **except** a picture sent to your
own computer, which travels unencrypted when your computer's address starts with `http://` (see
**Pictures sent to your own computer** below).

- **The app's own files, if you use it as a web page.** Your browser asks our host for them. See
  **The app as a web page** below. The Android and iOS apps hold theirs already and ask for none.
- **A file you export.** FIT, GPX, TCX, a workout, or a whole-account export. It goes wherever you
  put it and it is then out of the app's hands. One button on a ride saves its file and then opens
  another site's upload page in your browser. If you have set privacy zones, the file is trimmed by
  them; if you have none, it holds the whole ride. The app sends that site nothing. The site sees
  what any site you visit sees, and what you give it.
- **A route you choose to share.** A copy, trimmed by your privacy zones.
- **Signing in to an instance you chose to connect to.** This device's public key, the name other
  riders will see if you type one, and — as with any server — your internet address and your device
  or browser type. See **An instance you connect to** above.
- **A private room you make or join on that instance.** The route of a room you make — refused
  before anything is sent if any of it is inside one of your privacy zones — the code you type to
  join one, your power and cadence while you ride in one, the weight you declare once as you join,
  and after a race its result. See **An instance you connect to** above.
- **What you sync with that instance, when you press *Sync now*.** Your rides, whole, with their
  positions and heart rate, and what goes with them — sealed on this device for that instance alone.
  It needs the instance's card. See **An instance you connect to** above.
- **A picture sent to your own computer, if you set one up and switch it on.** See **Pictures sent
  to your own computer** below.
- **A ride's numbers sent to your instance, when you ask for an analysis of it** — never a
  picture. See **A ride analysed on your instance** below.
- **Your own key for a hosted model service, sent to your instance, if you store one there** —
  sealed on this device so that only your instance can open it, and not kept on this device. With
  it, if you agree to that service: **your list of words to mask and your privacy zones**, sent
  to your instance so that it can mask what it sends on. See **Questions your instance sends to a
  service you agreed to** below.
- **A summary of each block you ride, sent to your instance during the ride, if you switch on
  *Re-plan during the ride* for that ride** — sealed on this device for that instance alone, with
  the workout's blocks, a heart-rate hold's range in beats per minute included, and your workout
  goals, the heart rates you chose included and the time you want in your range left out. Never a
  second-by-second recording or a position, and never sent on to a hosted service. See **Block
  summaries sent to your instance during a ride** below.
- **Start and stop, and pictures, between your tablet and a side-camera phone, if you pair them.**
  The pictures go from the phone to your tablet and no further, unless you switched on sending
  them to your own computer or to your instance. See **A second phone you pair as a side camera**
  below.
- **The side camera's pictures, sealed, sent to your instance, if you switch that on** — and on
  from there to a hosted service you hold your own key for, only if you also agree to that service
  by name. See **Side-camera pictures sent to your instance** below.
- **Map tile requests, when a map is on screen or a route is read for the realistic world.** Map
  tiles are **on by default**, and you can turn them off in Settings → *Ride map*. To draw a ride
  that has a GPS track, your device requests map tiles from `tiles.openzigs.com` — a single static
  file this project keeps on Cloudflare R2 storage, served through Cloudflare. Nothing is sent with
  the request but the request itself: no ride data, no account, no cookie and no identifier. But the host
  sees your IP address and which tiles you asked for, and for your own ride that is roughly **where
  you rode** — including inside your privacy zones, because your own view of your own ride is never
  trimmed. That is what the host sees while it answers. **Cloudflare, which runs the host for us,
  keeps a record of each map request — your IP address, the time, and your device or browser type,
  not which part of the map — that our Cloudflare account can see for up to 7 days**, as part of the
  standard traffic analytics Cloudflare keeps for every site it serves, which cannot be switched off.
  The map is one file and the app picks each tile out of it with a byte range, which that record
  does not include: every request in it names the same file. Seven days is how far back this
  project's Cloudflare plan lets its account look (Cloudflare's
  [Security Analytics availability table](https://developers.cloudflare.com/waf/analytics/security-analytics/)
  gives *"up to the last 7 days"*). This project's Cloudflare account can look at it. **We do not use it and we do not share it**: it
  is not linked to your rides or to any account, and we do not use it to
  identify you or to work out where you are. No further logging, log export or analytics of those
  requests is turned on, and that is checked before every release. Cloudflare handles the traffic
  as our service provider, under its own privacy policy. With map tiles off, the app requests nothing
  from `tiles.openzigs.com` and draws your route on a plain background, with the OpenStreetMap
  credit beneath it.
  **The realistic world's towns.** Unless you choose the standard world in Settings — the realistic
  world is the game's default — when you choose a route for a game ride, or save a route, your device requests the map tiles along that
  route — up to about 250 m either side of it — from the same file on the same host, once for that
  route, and keeps what it read on this device, so riding the route again requests nothing. That
  outlines where the route goes more closely than a map view does, because the tiles are the most
  detailed ones the file has. **It never requests a tile near one of your privacy zones**, and the
  game draws the world there without map data; the gap in what is asked for does show the host that
  something was left out. No such reading starts while a ride is recording. One that is still under
  way when you start the ride goes on until it is done or the ride ends, for the same tiles, so the
  scenery can come in further along the road; where you are on the route is not part of it. No
  request is made when you have chosen the standard world in Settings, and none with map tiles off.
  What is kept is map data and never leaves your device: it is
  not in an export, not synced, and not sent to an instance.
  **A route you draw or redraw.** When you draw a route in the route planner, or redraw part of one
  in the route editor, your device requests the heights of the ground along the line from
  `tiles.openzigs.com`, so the route is saved with its climbs. They come from a second static file
  there, a terrain archive, and the app picks squares out of it with byte ranges, when the line
  first reaches a square it does not already hold. A square is a fixed cell of that file's own grid,
  about 7.5 to 9 km across, and never centred on your line, your home or you, so the host can tell
  roughly which area the route is in, as it can from the map on the same screen. The line itself,
  its waypoints and every coordinate stay on your device. It reads near your privacy zones the same
  way as anywhere else, so the requests do not show where a zone is. Cloudflare's record of each of
  these requests is the same as for a map tile, and names the terrain file. With map tiles off the
  app requests no heights, and a drawn route is saved flat. A copy of the app built to use a
  map host other than `tiles.openzigs.com` requests no heights from `tiles.openzigs.com`: it reads
  them only from an archive whoever built it chose.
  **Following roads on a route you draw, with no instance.** When the route planner follows roads
  for a leg and you are not connected to an instance that routes it, the app works the route out on
  your device, with a routing engine that runs inside the app, and requests the squares of a routing
  map the leg crosses from `tiles.openzigs.com`: files of a routing graph there, one file per square.
  A square is a fixed cell of the graph's own grid, a quarter of a degree a side (about 28 by 22 km
  in the United States), and never centred on your line, your home or you, so the host can tell
  roughly which area the route is in, and the name of each file says which square it is. Your
  waypoints and the line stay on your device. It reads near your privacy zones the same way as
  anywhere else, so the requests do not show where a zone is. Cloudflare's record of each of these
  requests is the same as for a map tile, and names the file, and so the square. With map tiles off
  the app requests no routing map, and the leg is drawn as a straight line. A copy of the app built
  to use a map host other than `tiles.openzigs.com` requests no routing map from
  `tiles.openzigs.com`.
  **An open-world ride.** An open-world ride has no route chosen in advance, so it reads the map
  as you go, from the same file on the same host. When it starts, your device requests the tiles of
  the block your start is in and of the eight blocks round it; a block is a fixed square of the map's
  own grid, about 1.6 to 2.2 km across, and never centred on your start, your home or you. As the ride
  goes on, each time you ride into a new block it requests the blocks that come into reach, after a
  random wait of up to 30 seconds. It reads the heights of the ground the same way, so the road has
  its real climbs: from the terrain archive on the same host, it requests the one to four squares,
  each about 7.5 to 9 km across, that hold those blocks. So **for as long as an open-world ride goes on, the host sees
  requests that follow where you ride, block by block**: which blocks, in what order and when, from
  which someone could work out roughly where you rode and the streets you probably took. Unlike a
  route's read, an open-world ride reads the blocks round your privacy zones the same way as
  anywhere else, so the requests do not show where a zone is. Your start and your position are never
  sent, only the blocks. Your device **keeps each block it read whole on this device**, with the
  names of its streets and when you last rode through it, up to 256 blocks for each rider, the least
  recently ridden going first, so riding there again requests nothing for those blocks. Which blocks
  are kept shows roughly where you have ridden, and when. What is kept is map data and never leaves
  your device: it is not in an export, not synced, and not sent to an instance, and it is erased
  with the rest of your data. With map tiles off an open-world ride cannot start, and asks for nothing.
  Indoor rides, the map drawn during a game ride, and every game ride but an open-world one request
  nothing from the map host while you ride. If you use the app as a web page, a ride can still ask the page's own
  host for the app's files (see **The app as a web page** below). The tiles cover the
  contiguous United States; elsewhere the map shows your line on a plain background, the game draws
  its towns without map data, and after
  reading the file's index the app requests no tiles at all. A build of the app can be pointed at another tile
  host — the map and the game's towns both read from it — or at none, in which case the game draws
  the world it always has.

## The app as a web page

The same app opens in a browser, at an address of this project's, with nothing to install. All of
this policy covers it. Three things are different from the Android and iOS apps.

**The page has a host.** Cloudflare serves the app's own files for us: its code, pictures and sounds.
For each file your browser asks for, Cloudflare sees your IP address, the time, your browser type and
the file's name. **Some names show what you do in the app or what you chose:**

- **Which built-in route you ride, when, and roughly how far along it you are.** Some built-in routes
  have light of their own for the realistic world, and the app asks for it a stretch at a time as you
  ride.
- **The paint on your bicycle**, which you choose in Settings.
- **That you use one of three things**: the realistic world, the side camera's analysis in this
  browser, or routes that follow roads. The app asks for the files of each when you use it. It also asks
  for a few of the realistic world's files when you look at the picture of your rider in Settings, unless
  you have turned that world off. Which rider you chose does not change what it asks for.
- **Which parts of the app you open**, until your browser has a copy of its own.

No name holds anything you typed, where you are, or a number from a sensor. **The app never sends its
host a ride you recorded, your heart rate or where you are**, and it sets no cookie. Cloudflare keeps
a record of these requests that our Cloudflare account can see: your IP address, the time, your
browser type and the file's name. Cloudflare decides how long it is kept, and we cannot delete it on
request. We do not use it and we do not share it, and it is not linked to your rides or to any account.
After the first visit your browser keeps its own copy of most of the app, and most visits ask for
little.

**Your rides are in that browser only.** They are kept in its storage for this one site, on that
device. Another browser does not have them, and neither do we. Clearing that browser's browsing data
deletes them. The app asks the browser not to remove them when the device is short of space; the
browser may refuse, and Settings says which it answered. To keep a copy, use **Files → Take everything
with you**. In the Android and iOS apps this is one .zip file. Open it first, then import the ride
files inside it.

**This copy cannot connect to an instance**, and sends nothing to one. What this policy says about an
instance does not apply to it.

## An instance you connect to

An **instance** is an On Your Left server that lets riders ride together. Anybody can run one. You
choose whether to connect this app to one, and to which, on Settings → *Instance*. **Nothing is sent
to any instance until you choose it — by typing its address, or, where the app offers it, by picking
it from a list that names it — and press *Connect*.** The screen lists what the instance will receive
before you press it.

**Who you are sending it to.** An instance belongs to whoever runs it:

- **An instance you run yourself** is yours, the way the computer under **Pictures sent to your own
  computer** is yours. We never see what it receives.
- **The project's own instance** is ours. It runs on this project's maintainer's computer, at their
  home, and the maintainer is its operator. You reach it through **Cloudflare Tunnel**: the encrypted
  connection from the app ends at Cloudflare's edge, so **Cloudflare decrypts and carries the traffic**
  between you and that computer, as our service provider, under its own privacy policy.
- **The project's hosted instance** is ours too, and a different server: a rented one in the United
  States, which this project runs for riders who do not run their own. You reach it directly: the
  encrypted connection from the app ends on that server, and **Cloudflare does not carry its
  traffic** — it only answers the lookup of its name. What is different there is described under
  **The project's hosted instance** below.
- **Anybody else's instance** is theirs, under their own terms. We cannot see what it does with what
  it receives, and we cannot delete it for you.

**How it travels.** The app talks to an instance only over `https://` (and `wss://` for a room),
which is encrypted on the way. It refuses a plain `http://` address, before sending anything, unless
the instance is on the same computer as the app (`localhost`). It will not follow a redirect
somewhere else.

**What is sealed, so that only the instance can read it.** When you paste or scan an instance's
**card** — a line its operator gives you, which names the instance's key — this device can seal what
it sends: encrypt it, on this device, for that instance alone, inside the encrypted connection. Then
Cloudflare, which carries the project's instance's traffic, carries it without being able to read
it. Everything you sync is sealed, and so are your recovery codes, the list of your devices, adding
and removing a device, recovering your account and a recovery address you give; none of those is
offered without the card. The
app seals only in the Android and iOS apps, or in a copy of the web app loaded from your own computer,
because a web page served from anywhere else could be changed on the way to take the seal off. What
Cloudflare still sees, even then: that you are talking to the instance, from which internet
address, when, how often and roughly how much; the token that tells the instance which device is
asking; and the whole of anything that is not sealed — signing in with a device the instance
already knows, your name there, and a room you make, join and ride in.

**What each kind of data does.** The *when* in every row is **only after you connect**:

| Data | What leaves the device, and to whom | When | How to delete it |
| --- | --- | --- | --- |
| This device's public key | sent to the instance you connected to, which keeps it on your account there, with when it was added and last used. On a server where the owner has turned on the pages about riders, your account also keeps how it was made: by invitation, by approval or by open sign-up. The owner can see it. It is erased with your account. | when you press *Connect* | *Disconnect* makes this device forget the instance and ends this device's sign-in there, but the key stays on your account there. To remove another of your devices, press its *Revoke* button under **Your devices on this instance** on the Instance screen: its sign-ins end and it can never sign in again, and the instance keeps its key on your account, marked removed, with when it was removed. The app does not remove the device you are using, or the last device on your account. Every key is erased with your account: press *Delete my account on this instance*, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| The name other riders see | sent to that instance each time you press *Connect* with a name typed, or *Sign in as the owner* with one typed after claiming your own server, and each time you press *Change my name* on the Instance screen. From *Connect* or *Sign in as the owner*, the instance keeps it with your account only the first time it sees this device, and ignores it after that. When your name there changes, the instance also keeps each earlier name, and when it changed, with your account, for moderation | when you press *Connect*, *Sign in as the owner* or *Change my name* | change it with *Change my name* on the Instance screen; the earlier names stay with your account. It and every earlier name are erased with your account: press *Delete my account on this instance*, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| Your internet address, and your device or browser type | seen by the instance, and by Cloudflare on the way to the project's own instance, as by any server you connect to. The project's own instance does not write your address to its log or its database: it holds it in memory only, for at most an hour, to limit how many requests one address can make. Cloudflare keeps a record of each request to the project's instance — your IP address, the time, and your device or browser type — that our Cloudflare account can see for up to 7 days, as it does for a map request; we do not use it or share it. The project's hosted instance holds your address the same way, in memory only and for at most an hour, and its server writes no access log; Cloudflare only answers the lookup of its name, and sees none of your requests to it. Anybody else's instance decides for itself | every time the app talks to the instance | the project's own instance keeps no copy of your address to delete, and Cloudflare's record ages out of what our Cloudflare account can see after 7 days — we cannot delete it on request. For anybody else's instance, ask its operator |
| A recovery address | **only if you add one** on the Instance screen ([#3742](https://github.com/openzigs/onyourleft/issues/3742)): the email address, sealed, goes to your instance, which keeps it with your account, with when it was confirmed and which of your devices gave it, and mails a single-use code to it — when you give it, and when you ask to recover your account by mail — and, once it is past its first week, a notice when something about your account changes: it was recovered, a device key was added, your recovery codes were replaced, a recovery address was removed or your username was set or changed, with when, and never the name or a code. Whoever carries that mail can read it. The owner of the server can show this address on its admin pages, to answer you when you write. Each time it is shown is logged, and so is a try that was refused. An instance that sends no mail keeps no address | when you press *Mail me a code* | press its *Clear* button under **Recovery addresses** on the Instance screen (one past its first week also needs one of your recovery codes); a full reset of your recovery codes clears every address; and it is erased with your account: press *Delete my account on this instance*, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| What you sync: your rides, and what goes with them | **only if you sync** with the instance, which needs its card: *Sync now* on the Instance screen, offered once you are connected with the card ([#1195](https://github.com/openzigs/onyourleft/issues/1195)). A sync sends each ride on this device that the instance does not hold, as a file this device writes from the ride (a ride imported from a GPX or TCX file is sent as a FIT file too, not as the original), with every sample, **its positions and heart rate included, not trimmed by your privacy zones**, because it is your own copy, and with a signed record that carries the ride's name, when it started and its time zone, its elapsed and moving time, its distance and its average power if it has one — signed with this device's key; each ride's write-up and side-camera report (sentences, and the summary of how your position changed — differences, never a picture); a short summary of each ride that this device writes from its numbers, with no position, date or name in it, so that a later analysis can look back at your history; your notes on your rides, your goals and the documents you added for the analysis; your saved workouts, each one's name, description and blocks, so that an analysis can look at them; your workout goals, the numbers you chose on the workout goals screen, so that another of your devices can use them; the record of each re-plan accepted or refused during a ride, kept with that ride, so that another of your devices has it; and your answer to *May be raced* for each ride. All of it is sealed for that instance alone, as described above. The instance keeps it with your account, and shows none of it to another rider, except a ride you said may be raced, as the next row says: no other rider is sent your rides, and none is sent a position. A sync also brings to this device what another of your devices synced there, your saved workouts included | when you press *Sync* | delete a ride, note, goal, document or saved workout on this device, or clear your workout goals, and then sync: the instance deletes it too, its original file with it, and keeps only a mark that it was deleted: a fingerprint of the file and when the instance received it, and nothing else of the ride. *Disconnect* and erasing this device do not reach what the instance holds; to have it all erased, press *Delete my account on this instance* on the Instance screen, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| A searchable copy of what you synced, for the analysis | your instance cuts your synced write-ups, ride summaries, goals, notes and documents into short passages and works out a searchable copy of each with a model on its own machine or its own private network, never a service, so that an analysis can look back at your history. It is not in the instance's export, which says only that the copy exists, which model made it and how many passages it holds | when you sync | goes when its source goes: delete a ride, write-up, goal, note or document here and sync, and your instance deletes its passages in the same step. Erasing this device does not reach it; it is erased with your account on the instance: press *Delete my account on this instance* on the Instance screen, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| A ride you said may be raced, as another rider's ghost | **only if you tick *May be raced* on a ride's page and then sync** ([#331](https://github.com/openzigs/onyourleft/issues/331)), and only for a ride on one of your saved routes that none of your privacy zones comes near. This device then tells the instance a fingerprint of that route (a SHA-256 of its points and heights, never the route itself). Another rider on the same instance who holds the same route, imported from the same file, and asks to race a ghost on it may be sent that ride: your display name and your speed, second by second. Never a position, a date, your heart rate or your power, and never a list of riders: one ghost at a time. A rider you blocked, or who blocked you, is not sent it. They race it on their own screen during their ride, and the app does not keep it | when you sync after ticking it | untick *May be raced* and sync: the instance stops sending it at once, and forgets the fingerprint. Add a privacy zone near the route and sync, and it stops too. To have everything erased, press *Delete my account on this instance* on the Instance screen, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| Asking for another rider's ghost | **only if you switch on *Race another rider's ghost*** before a ride ([#331](https://github.com/openzigs/onyourleft/issues/331)): when you press *Ride*, a fingerprint of the route (a SHA-256 of its points and heights, never the route) is sent to your instance, sealed for it alone. It answers with at most one rider who agreed to be raced on that route: their display name and their speed. This device holds that only for the ride, and keeps none of it afterwards | when you press *Ride* with the switch on | — |
| A segment you publish | **only if you press *Publish to …*** on a segment's page ([#68](https://github.com/openzigs/onyourleft/issues/68)), offered only for a segment that is *Anyone* on this device and no part of which is in one of your privacy zones: its name, sport and path — a stretch of your own ride — and how close and in what direction a ride must pass its ends, sealed for your instance alone. The instance shows it to every rider on that instance, so that they can add it and match their own rides against it; it never says who published it. It keeps it with your account | when you press *Publish* | press *Withdraw this segment from …* on its page: the instance deletes it, with every effort any rider shared on it (their own copies stay on their devices). If you sync while one of your privacy zones covers any part of its path, this device withdraws it for you in the same way, with every effort any rider shared on it, without you pressing anything. Deleting your account on the instance does the same for every segment you published, or ask the instance's operator |
| Your efforts on a published segment, and the visibility of the rides they came from | **only if you press *Share my efforts on this board*** on a segment's page ([#68](https://github.com/openzigs/onyourleft/issues/68)), and only for rides you have synced: for each ride, that it is now *public* — here and on the instance — and for each effort on the segment, when it started and how long it took. Never a position. An effort that starts or ends in one of your privacy zones, and every effort on a segment that passes through one, is sent marked as such: the instance keeps it for your own board and never shows it on anybody else's. If your instance does not take a ride's efforts, the ride is put back as it was, here and there. Every rider on that instance whom you have not blocked, and who has not blocked you, sees your display name and your fastest time on the segment's board; nobody sees when you rode it. The board is that instance's only. An effort faster than a rider or a runner can go ([leaderboard integrity](leaderboard-integrity.md), [#69](https://github.com/openzigs/onyourleft/issues/69)) is kept off every board and shown to you with the reason, and the instance records that it excluded it, with you as its rider, in its append-only integrity record | when you press *Share* | press *Take my efforts off this board*: the instance deletes your efforts on that segment and nothing else. The rides stay *public*, here and there, and your efforts on other segments stay on their boards. If you sync while one of your privacy zones covers any part of a segment's path, and you shared an effort on it that any of its boards may show, this device takes your efforts off it for you in the same way, without you pressing anything. To find them it asks your instance for the list of your own shared efforts, and it sends the fingerprint (SHA-256) of each ride that has such an effort there, which your instance already holds. A ride whose efforts on that segment were all kept for your own board stays; a ride with any other effort there is taken off whole, with those kept efforts too. Deleting a synced ride on the instance deletes its efforts too, and deleting your account deletes them all, or ask the instance's operator |
| A segment another rider published, added to this device | **only if you press *Add* under *Segments on …*** on the Segments screen ([#68](https://github.com/openzigs/onyourleft/issues/68)): this device asks the instance for that segment, checks that its path is the one its identifier names, and keeps a copy as one of your own segments. Nothing about your rides is sent to add one, and the list of segments the screen shows names and distances only | when you press *Add* | — |
| Reading a segment's board | when you open the page of a segment that this device would offer to your instance — *Anyone* here, with no part in one of your privacy zones — or that you added from it: the segment's identifier — a fingerprint of its definition — sealed for your instance alone, to ask whether it is there. Nothing is sent for any other segment when you open its page. If it is there, the board is asked for the same way, and the instance answers with up to 50 riders' display names and times, and whether each is yours. This device keeps none of it after you leave the page. This device remembers the identifier of each segment you published or shared efforts on, until you disconnect or erase it, so that on one it would no longer send you can still press *Withdraw this segment from …* or *Take my efforts off this board*: that press sends the identifier, to take it off, and *Take my efforts off this board* also sends the fingerprint (SHA-256) of each synced ride the efforts came from, which your instance already holds. While you have at least one privacy zone, each sync also asks your instance, the same sealed way, for its list of segments, for the list of your own shared efforts, and for the path of each segment that is yours and of each other segment on which you shared an effort that any of its boards may show, so that this device can take off what a zone covers (see the two rows above). When your instance does not give it a segment's path, it uses this device's own copy of that segment, if it holds one whose path is the one the identifier names. If neither has it, that segment is not checked, and your efforts on it stay as they are until a sync can read its path. It reads no segment's board. While the app stays open and your zones are unchanged, it asks for each path it was given once: it remembers, by the segment's identifier and in memory only, whether that path enters one of your zones, and forgets that when you change a zone or close the app. Those requests tell your instance that you have at least one zone, and which segments' paths it covers. This device keeps none of the other answers after the sync | when you open the page, and when you sync while you have a privacy zone | — |
| A flag you raise on another rider's time, or on a segment as hazardous | **only if you press *Flag this time* or *Flag it as hazardous*** on a segment's page ([#69](https://github.com/openzigs/onyourleft/issues/69)), offered only on a segment you have shared an effort of your own on, at most 10 a day: which time or which segment, and a reason from a short list, sealed for your instance alone. The time leaves every board at once (its rider still sees it, and their ride is unchanged), and a segment that 3 different riders have flagged as hazardous ranks nobody. The rider whose time it was is not told who flagged it. The instance's moderators can read that you flagged it, whose it was, why and when, in an append-only record | when you press *Flag* | your flag goes when you delete your account on the instance, and the time comes back on the board. The instance's append-only integrity record keeps that the time or the segment was flagged, whose time it was, why and when, but it no longer says that you flagged it: deleting your account takes your name out of every entry you raised. Ask the instance's operator for anything else |
| Analysis jobs and write-ups | when you ask for an analysis, the ride's numbers go to your instance. A job that ends without a write-up is deleted after 7 days. One that finishes keeps its write-up and the ride's numbers it was written from — the side camera's measurements included, if they were sent — with your account until your account there is erased; its progress is deleted after 7 days. The write-up is in your account's export there, and the ride's numbers are not. For an analysis by a service you agreed to, it also keeps a record of what it sent the service, after masking, for as long as it keeps the job, and that record is in the export. Another of your devices shows the write-up once this device has synced the ride's write-up there. See **A ride analysed on your instance** below | when you press the button on a ride's page | erased with your account on the instance: press *Delete my account on this instance* on the Instance screen, or ask the instance's operator, as described under **Deleting what an instance holds** below. Deleting the ride does not remove them |
| Block summaries, for a re-plan during the ride | **only if you switch on *Re-plan during the ride* for a ride**: a summary of each block you have ridden so far — how long it lasted, your mean and highest heart rate, how long your heart rate was inside the range you chose, your mean power as a share of your threshold power, your mean cadence, and how many times the target had to be eased — with the blocks of the workout as it stands, a heart-rate hold's range in beats per minute included, and your workout goals, the heart rates you chose included and the time you want to spend in your range left out, sealed for that instance alone. Never a second-by-second recording, a position, a date or a name. A model on your instance's own machine or its own private network reads it; this app never asks a hosted service for a re-plan. Your instance keeps each request and its answer for 7 days. See **Block summaries sent to your instance during a ride** below | during a ride, as a block begins, and never more often than every 3 minutes, while the switch is on, and once as the workout starts, naming no ride | switch it off and nothing more is sent — *Switch re-plans off*, beside *End workout*, while the workout runs; it then stays off for the rest of that workout; each request ages out of your instance after 7 days, and is erased with your account on the instance: press *Delete my account on this instance* on the Instance screen, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| The race as it stands, for AI bots in a lap race | **only if you choose *AI bots* for a lap race and agree, naming your instance and its model's address** ([#2710](https://github.com/openzigs/onyourleft/issues/2710)): each bot's place, gaps, energy and move, and your place, who is just ahead of you, your gaps to the racers either side of you and to each bot, whether you are drafting, and your watts per kilogram, and the road ahead of the leading bot as grades and distances along it, sealed for that instance alone. Never a position, a date, a name or a number of watts. A model on your instance's own machine or its own private network reads it; this app never asks a hosted service for it, except on the project's hosted instance, whose AI service reads it on the project's key and masked (see **The project's hosted instance**), and your instance keeps none of it — only your agreement, the model address it names and when, with your account | about once a second during a race with AI bots | switch *AI bots* off, or press *Withdraw consent* in the lap race's setup: the next request is refused and the race goes on with the app's own bots; a change of the model's address withdraws it too. Your agreement is erased with your account on the instance: press *Delete my account on this instance* on the Instance screen, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| The AI pacer's view of your ride | **only if you switch on *Let the AI on your server coach you through the pacer* for a ride with a pacer, and agree to it, naming your instance and the address of its own AI model** ([#2712](https://github.com/openzigs/onyourleft/issues/2712)): at the start of the ride and then about once every 30 to 60 seconds (since the owner's ruling of 2026-11-20 on [#2864](https://github.com/openzigs/onyourleft/pull/2864); every few seconds before it), the pacer's chosen power per kilogram, how it is riding and, since [#2835](https://github.com/openzigs/onyourleft/issues/2835), why (a word such as *the rider has dropped back*, chosen on this device), how far you are ahead of it or behind it (since [#2777](https://github.com/openzigs/onyourleft/issues/2777) also as a word — ahead, level or behind — and whether the gap is growing, steady or shrinking since the pacer last decided (about every 5 seconds), both worked out from that same gap and your speed, and since #2835 the gap in seconds, how long you have been there and how far the gap moved in the last half minute), your power per kilogram (from your own weight, on this device), whether you are in its draft, the grade just ahead of it and the road beyond it as grades and distances along it (the next climb and descent, and the climbing left, never where it is), how far it has to the finish and how long you have ridden; and, from the sensors you have paired and only while each is reading ([#2760](https://github.com/openzigs/onyourleft/issues/2760)), your power per kilogram over the last three seconds and the last minute, whether it is rising, steady or fading, its zone and how long you have held it at or above your threshold (the zone and the time only if you set a threshold power), your cadence, and your heart rate with whether it is rising, steady or falling and its zone (only if you set a threshold heart rate), and since #2835 how far your power, cadence and heart rate moved against the half minute before, as numbers; and the pacer's own last few lines, so it does not repeat them — sealed for your instance alone, and passed by it only to its **own** AI model, never a hosted one — except on the project's hosted instance, which passes it, masked, to the AI service it names, on the project's key (see **The project's hosted instance**). **No position, no place, no date and no name is in it.** The instance answers one short line for you and, since #2835, nothing else — how the pacer rides is worked out on this device, from that same gap and the road — and keeps neither the question nor the answer; your instance's post-ride write-ups wait while the ride runs. When you switch it on, one short question with nothing of yours in it is sent so that the AI model is ready; on the project's hosted instance your instance sends nothing to its AI service for that, because that service, on the project's key, has nothing to load. This device keeps, with the ride, a record of **every decision the pacer made** (about every 5 seconds, and every second in the first 30), including each one that asked no question (logged as *unasked*): for each, how the pacer rode and why, where you were against it (ahead, level or behind, and by how many seconds), and, for a decision that asked, when it was answered and whether a line was shown; and for each decision in the first 30 seconds how hard you were riding against the pacer (*startFrom*, your power per kilogram as a share of the pacer's, in hundredths). It does not keep the lines. The same agreement lets AI bots race you | while the ride runs | the instance keeps neither the questions nor the answers. Press *Withdraw consent* under the switch, and the next question is refused; the consent itself is erased with your account on the instance, which you or its operator can delete, as described under **Deleting what an instance holds** below |
| A hosted model key you paste | held by your instance, encrypted, and used only for what you asked it to send that service: your own analyses and, if you separately agreed to that, your side camera's pictures. It is never sent back to this device. See **Questions your instance sends to a service you agreed to** below | when you paste it | removed when you press *Remove my key from my instance*, and erased with your account on the instance |
| Your hosted consent | the address of the service you agreed to, and when, kept by your instance with your account and in its export | when you tick the box that agrees to it | withdrawn when you untick it, or when you store a key for another service; erased with your account on the instance |
| Your words to mask and your privacy zones | copied to your instance so it can mask what it sends to a service — the list, and each zone's name, where it is and how large — kept with your account and in its export | when you agree to a hosted service there, and again each time you ask for an analysis by it | removed when you withdraw your agreement, or when you remove your key unless the operator's command set a key for your account, and erased with your account on the instance: press *Delete my account on this instance* on the Instance screen, or ask the instance's operator, as described under **Deleting what an instance holds** below |
| In a room: power, cadence, the weight you declare, and your display name | **only if you make or join a private room** ([#784](https://github.com/openzigs/onyourleft/issues/784), [#785](https://github.com/openzigs/onyourleft/issues/785)) — a group ride or a race on one rider's route, joined by a code they share. While you ride in one, your power and cadence go to the instance running it twice a second — never your position: the room works out where you are from your power — and the weight you declare goes once as you join, for the room to simulate you, and is not shown to anybody. The code you type to join goes once, in the request and never in an address, and the instance keeps only a fingerprint of a room's code, never the code. The other riders in the room see where you are on the room's road; in a race, they also see your name and, every second while it runs, your power-to-weight (watts per kilogram, W/kg), how many seconds ahead of or behind each of them you are, and a mark if the room's check on power has marked you. Your weight and your watts are never sent or shown to them, but your speed and your power-to-weight are both in what they receive, so someone who knows the physics can work out your weight to within a few kilograms, and from it your watts. This app tells you so before you make a race or ride in one. The instance keeps, with your account, which rooms you made or joined | while you ride in a room; the code, when you press *Join the room* | your power, cadence and weight are not kept after the ride; to have the list of rooms you made or joined erased, erase your account there: press *Delete my account on this instance* on the Instance screen, or ask the instance's operator to erase it, as described under **Deleting what an instance holds** below |
| The route of a room you make | **only if you make a room** ([#784](https://github.com/openzigs/onyourleft/issues/784)): the route you choose — its roads and heights, not its name and no times — goes to the instance, which shows it to the riders you share the room's code with. If you list it as a **public room** ([#788](https://github.com/openzigs/onyourleft/issues/788)), where your instance offers them, the instance also lists it to every adult rider there who may join public rooms — its kind, the start you chose, its length and its climb, never its route and never your name — and shows the route to whoever joins it. A route that starts, ends or passes inside one of your privacy zones is refused before anything is sent. The route is deleted from the instance when the room is over, and a room is over when a race in it has finished; when a group ride in it has had nobody in it for a minute; when a race in it was interrupted because the instance restarted; when nobody is riding in it a day after it was made, whether or not anybody ever joined it; or when you erase your account on that instance. Anybody still riding in the room when it ends rides on, but nobody else can join it | when you press *Make a room* | deleted by the instance when the room is over — within about a day of being made, unless somebody is riding in it then, and at once if you erase your account there; to have it deleted sooner, ask the instance's operator |
| Race results | **only if you ride a private race** ([#785](https://github.com/openzigs/onyourleft/issues/785)): when you cross the line, the instance keeps your result — your place, your time, your power-to-weight over the race (watts per kilogram, W/kg) and any plausibility flag the room raised, which says only the length of time over which your power-to-weight went past the room's ceiling — visible to that race's participants only, until your account on the instance is erased. Nobody can see a race's result until every rider is across the line or out of the race, and a race interrupted because the instance restarted publishes no result. Every rider in the race sees every rider's result, flags included; beside another rider it shows power-to-weight and never watts, and this device alone shows your own watts beside your own result. A ride in a room is always recorded on this device, from when the room lets you in, and this device keeps with that ride your place in the race and how many finished, as the room told it — or, if you ended your ride after crossing the line and before the room gave places, that you finished and, where the room's standings had you across, your place among the riders already across and how many they were; or that you left the race before it was over — and nothing of any other rider. That copy is in the account export and is not sent to your instance when you sync. Nobody sees your weight | when you cross the line | press *Delete my account on this instance* on the Instance screen, or ask the instance's operator to erase your account, as described under **Deleting what an instance holds** below. The other riders' results for that race stay, and show you as "a rider", with no name and nothing of yours. The copy kept with your ride on this device goes with the ride when you delete it, and *Erase everything* removes it |
| A report you make about another rider | **only if you press *Report*** on a rider in a room you ride in ([#789](https://github.com/openzigs/onyourleft/issues/789)): whom you report, the reason you choose from a short list, the room and how many seconds into the ride it was. Your instance keeps it with your account and the time. Its owner and its moderators can read it, your account id included. The rider is not told who reported them, unless a moderator names you in the reasons they give, because the rider could not understand the decision without it | when you choose the reason | the app has no button that takes one report back. Your account export on the instance lists the reports you made. They are kept with no end date today, and erased with your account: press *Delete my account on this instance*, or ask the instance's operator, as described under **Deleting what an instance holds** below. If a moderator named you in the reasons they gave, your name stays with those reasons. |
| A report about you | another rider's report, as the row above says. In a group ride or a race, the room also reports you by itself when your power goes past what it accepts as possible for a person: its limit in watts per kilogram, and for how many seconds you were over it. Your instance keeps each report with your account id, and its owner and its moderators can read it | when somebody reports you, or a room's check on power marks you | you cannot delete one, and it is kept with no end date today. **It stays when you delete your account there**, but the limit and the seconds are erased from it: your account id stays in it, and then leads to no account. Another rider's report goes when that rider's own account is erased. Ask the instance's operator what they hold about you |
| An appeal against a moderator's decision | **only if you send one** from the Instance screen ([#911](https://github.com/openzigs/onyourleft/issues/911)): your words, the time and the decision it is about. Your instance keeps it with your account id and the answer. Its owner and its moderators can read it, and you can read the answer on the Instance screen | when you send the appeal | you cannot delete or change one. The appeal, its answer and the decision are kept with no end date today. **They stay when you delete your account there**: your account id stays in them, and then leads to no account. Ask the instance's operator what they hold about you |
| Your username | **only on a server that asks for one**, as the project's hosted instance does when you sign up ([#3509](https://github.com/openzigs/onyourleft/issues/3509)): the name you choose, for signing in and recovering your account. Your instance keeps it with your account and when it was set. The owner of the server can see it on its admin pages. No other rider is shown it or whose it is, but a person who signs up or changes theirs and tries the same name is told that it is taken | when you sign up, and when you type it to recover your account | it is erased with your account: press *Delete my account on this instance*, or ask the instance's operator, as described under **Deleting what an instance holds** below. Somebody else can then choose it |
| Your voice, in a room's voice chat | **never sent by this app.** Where an instance offers voice chat, it happens on **Discord**, a separate service you choose to use: Discord receives your voice, and other riders in the voice channel see your Discord username and picture. Linking your Discord account to your account on the instance is **not in this version**, so the instance keeps no Discord id of yours | only if you join the voice chat | leave the voice channel; what Discord keeps is Discord's, under its own privacy policy |

**Public rooms are for adults.** Where an instance offers public rooms — rooms anybody on that
instance can join — they are **for people aged 18 or over only**, and you will be asked to confirm
your age yourself before joining one. The project's own instance does not offer public rooms, and
will not until its operator has completed the UK Online Safety Act's illegal-content risk and
children's access assessments ([#886](https://github.com/openzigs/onyourleft/issues/886)) and the EU
Digital Services Act's notice-and-action mechanism is in place
([#887](https://github.com/openzigs/onyourleft/issues/887)).

**A report sent from an instance's notice page.** Every instance has a page, linked from *About*
and from the references under a room and a race's result, where anybody, with or without an
account, can report content on it that they think is illegal
([#907](https://github.com/openzigs/onyourleft/issues/907)). The page is the instance's, not the
app's: the app only links to it. What you type there — why you think the content is illegal, which
items, where, and your name and email address only if you choose to give them — is kept by that
instance as you sent it, and shown only to the person who moderates it, who may write to the address
you gave. It is kept as the record of what the instance was told and when. **Six months after the
instance's moderator records what they decided about it**, the instance erases your name, your email
address and the words you typed — why, and where
([#1381](https://github.com/openzigs/onyourleft/issues/1381)). It keeps the rest: the report's
reference, what kind of report it was, the items it named, whether you ticked the good-faith
statement, whether you gave a name and whether you gave an email address, when it was received, and
the moderator's decision with when they confirmed receipt, decided and told you. If the moderator
named you in the reasons they gave the person the report was about, your name stays with those
reasons. If the moderator has recorded no decision twelve months after the report was received, the
instance erases the same details then, and keeps the same rest
([#1923](https://github.com/openzigs/onyourleft/issues/1923)). **A backup of the instance
taken before that erasure still holds what was erased, for a limited time.** The project's own
instance keeps no backup for longer than 30 days. A backup is read only to restore the instance
and, once a month, to test that a restore works; the copy that test makes is erased when the test
ends. The instance erases whatever is due again when it starts after a restore
([#1381](https://github.com/openzigs/onyourleft/issues/1381)). The project's own
instance does not store your internet address with it: it counts reports from one address in memory
only, for at most an hour.

**Disconnecting.** *Disconnect* makes this device forget the instance's address and its sign-in to
it, and asks the instance to end that sign-in. Every ride stays on this device. What the instance
already holds stays there, rides you synced included, until you erase your account there (see
**Deleting what an instance holds** below).

**Your rides stay on this device.** Syncing copies them to the instance; it never moves them. A ride
the instance confirms it holds is still on this device afterwards, and a ride deleted on another of
your devices is hidden on the instance and kept on this one.

**Deleting what an instance holds.** You can erase your account on an instance from the app, as the
next paragraph says, or ask the instance's operator to erase it. The project's own instances erase
an account only from the app (#3982): a deletion cannot be undone, and an email cannot show the
account is yours, so if you lost your device, sign in again first with *Recover my account* on the
Connect screen, and never email a recovery code. If you cannot sign in at all, ask privately by
email, to **privacy@openzigs.com**, as described under **Contact** below and not in a public issue;
every sender gets the same reply, whether or not an account exists, pointing to *Recover my
account*, and none of your data is sent by email: you get it from the account export in the app.
Without the app on any device, a recovery code, or an email address on the account that the app can
mail a code to, nobody can show the account is yours, so it cannot be deleted and its data cannot be
seen. For anybody else's instance, ask whoever runs it.
The page at <https://github.com/openzigs/onyourleft/blob/main/docs/delete-your-account.md> says both ways, for anybody who no longer has the app.

**Erasing your account from the app.** On the Instance screen, while this device is signed in to the
instance, press *Delete my account on this instance*, and then *Delete it*. The instance deletes
your account and everything it holds about you, at once: your device keys and your name there, and
any earlier names; everything you synced; the searchable copy and the analyses it keeps for you; any
key of yours it holds, your agreement to a service, your words to mask and your privacy zones; which
rooms you made or joined, ending every room you made and deleting its route; and your race results,
which the other riders in those races then see as "a rider". It keeps its moderation log, the record
of what its moderators did and to whom, and, on an instance that offers free write-ups, the
fingerprint of an email address described under **How long it keeps things** below, if your account
used any of a new account's free write-ups. It also keeps the reports about you, the decisions about
you with the reasons you were given, and your appeals with their answers. They have no end date
today. Your account id stays in them, and then leads to no account. The reports you made yourself
are deleted. It also keeps its operator log. If the owner opened a page about you, asked to see your
email address, suspended your account or lifted that, ended its sessions or revoked one of its
devices on the admin pages, the entry holds your account id, and never your name, your address or
anything the owner typed. An entry for a try that was refused can hold your account id too. For
ended sessions and a revoked device, it also holds a reason from a short list, such as that a device
was lost. These entries have no end date today. The app asks with a statement signed just then by
this device's key, as well as its sign-in, so a sign-in taken from this device is not enough to
erase your account. Erasing cannot reach a copy anybody already saved, or another instance.
**Nothing on this device is deleted**: every ride stays here, and this device forgets the instance's
address and its sign-in, as *Disconnect* does. If your account there was suspended, the same button
is under **Decisions about your account**, on the same screen.

**What only the operator can do.** On the Instance screen you can also revoke another of your
devices, change your name there with *Change my name*, remove a hosted model key you stored there and
withdraw your agreement to a service (see **Questions your instance sends to a service you agreed
to** below). The app cannot remove the device you are using from your account, or remove your
earlier names without erasing your account: ask the instance's operator to do them, as above.

## The project's hosted instance

**The short version.** The project runs one instance itself, on a rented server in the United
States, for riders who do not run their own. **Zylos Labs LLC**, a US company, operates it for the
project: on the hosted instance, "we" and "the project" mean Zylos Labs LLC. **The project runs it,
and the project can read what you sync to it.** Sealing keeps what you sync from anybody between
your device and that server; it does not keep it from the server's operator, and there the operator
is us. Everything in **An instance you connect to** above is true of it too; this section says what
is different. Connecting to it is optional: the app needs no instance, and a rider with none loses
nothing it does on its own.

**Who it is for.** It is in a **beta**: **by invitation only**, for **adults aged 18 or over**, in
the **United States only**. It is **not offered in the European Union or the United Kingdom**.
Nothing on it is public: its rooms are private rooms, and what another rider sees is only what you
share with them there. Its [terms of service](hosted/terms-of-service.md) say so too.

**What we do with that access**, as rules:

- We read what you sync only **to run the service you asked for**, **to answer your own request**
  (an export, a deletion, a question you sent us), or **where the law requires it of us**.
- We **never sell** it, never use it for **advertising**, and never use it to **train an AI model**.
- Only the project's owner can reach the server. A change made through its operator command, its
  admin pages or the app's Operate area is written to the server's operator log: a migration, a
  backup or restore, a change to a key or a setting, an account erased, and the like. From the app
  or the admin pages, a change is kept only with its entry: if the entry cannot be written, neither
  is the change. Only the operator command's migrations, backups and restores still stand if their
  entry cannot be written, and the command says so where it ran. A moderation decision, such as a
  suspension, is written to the server's moderation log. One made from the admin pages is written to
  both logs. The admin pages can show the owner your account: your name, username and account id,
  whether it is waiting, active, suspended or refused, when it was made and how, whether you
  confirmed that you are 18 or over, your devices, each consent you gave and when, with the version
  of the wording you gave your health data consent to, and how much your account stores. They show
  your email address when the owner asks for it. They also show reports about you, your appeals and
  what was decided, in the words they were written in, and while you are in an open room, which one.
  They never show a recorded ride, a place or a figure of your riding or your health, except where
  somebody wrote about one in a report, an appeal or a decision. A rider's page also shows which
  room a report or decision came from, and says when a room reported them because a riding figure
  looked implausible, without the figure. From there the owner can also suspend your account or lift
  that, end its sign-ins, or revoke one of its devices. Each is logged. The page that shows both logs
  also shows which room a decision was about. **When the owner looks
  riders up on the server's admin pages, that is logged**: when, which list or which rider's page,
  how many names it showed, whether a list was searched or narrowed, and each time an email address
  was shown, but never the words that were looked for. An entry about a list does not say who was on
  it. One about a rider's page or email address holds that rider's account id, and it stays when the
  account is erased. So does an entry for a time the address was asked for and not shown. A rider's
  page also names the accounts that reported the rider or decided about them. Its entry counts them,
  and does not say whose they are. The page that shows both logs names accounts too. Opening it is
  logged once for each sign-in, without how many names it showed. When many riders have been shown
  in one day, the log notes that number too, and names no account. These entries are not in your
  account export. Ask us, and we will tell you the ones about you. Other reading is not logged, and
  the owner, who signs in to the server itself, can also read its database and backup files
  directly, which leaves no entry anywhere.
- The location rules of this policy hold there as everywhere: no coordinate in any log, error or
  message, your privacy zones trimmed from what is shared, and masking before anything goes to an
  AI service.

**Your consent to your health data.** At sign-up the hosted instance asks for a username, an email
address, that you are 18 or over, and — **in a separate box, unticked, apart from the terms** — your
consent to it collecting and keeping your **consumer health data**: everything you sync, and what a
room or race you ride in sends it without a sync — your power and cadence while you ride, your
declared weight as you join, and a race's result, which it keeps — all of which it treats as health
data. You cannot sign up there without it, because keeping what you sync is what it
is for; you can use the app with no instance and lose nothing. The app sends the version of the words
you were shown, and the hosted instance keeps **when you consented and which version**, as the
evidence of what you agreed to. Its own [Consumer Health Data page](hosted/consumer-health-data.md)
has every version's words, what it collects and why, who receives it, and your rights over it, as
Washington's My Health My Data Act asks.

**AI on the project's key.** On every other instance, an AI service gets a ride only on your own key.
On the hosted instance the project's own key may be used instead for **write-ups, and the AI pacer
and the AI bots, and nothing else**: a new account's 3 free write-ups, given once, and a monthly
allowance of minutes of the AI pacer and the AI bots
([#4004](https://github.com/openzigs/onyourleft/issues/4004)). Any of them runs on it only after you
agree to the AI service the hosted instance names, and the pacer and the bots only after you also
agree to them where you switch them on for a ride. A write-up sends what this policy already lists
under **Questions your instance sends to a service you agreed to**; the pacer and the bots send what
this policy lists for them in that table — for the pacer your power per kilogram, cadence and heart
rate and how you are riding against it, at the start of the ride and then about once every 30 to
60 seconds; for the bots the race as it stands and your place in it, about once a second during the
race — and the hosted instance keeps none of it. Every word is masked. Each
minute of a ride with one of their questions counts once against your monthly minutes; when they are
used, or the month's AI budget is, the ride carries on with the app's own pacer and bots and says
so. A key of your own takes the project's key's place for write-ups; the pacer and the bots are then
not offered on the service. The side camera's pictures never use the project's key. If that ever
changes, you are asked again first.

**Pictures of your body.** **Pictures of your body are consumer health data.** The project's key is
never used for a picture, and the hosted instance runs no picture model of its own, so with only the
first switch described under **Side-camera pictures sent to your instance** on, no picture of you is
looked at there. A picture of you is looked at only if you also switch on the second: sending the
side camera's pictures on to a hosted service **you hold your own key for**. That is a **standing
setting**, not a consent at each check: while it is on, about one picture a second goes, for as long
as the side camera films, until you switch it off. The hosted instance passes each picture on and
**never stores it** — not in its database, a file or its logs. That service is yours, not our
processor: what it does with your pictures, and how long it keeps them, is under its terms, and we
do not ask it for **zero data retention**. Your pose and the measurements worked out from it stay on
your device.

**The companies that run it for us.** Each is our processor, receives only what it needs to do its
job for us, and is under a data processing agreement before it receives any rider's data (recorded,
the fact and the date, in [processing agreements](hosted/processing-agreements.md)):

| Company | What it does | What it receives |
| --- | --- | --- |
| **OVHcloud**, in the United States | the server the hosted instance runs on, and an automatic backup of that server it keeps itself | everything the hosted instance holds, on its disks |
| **Backblaze** (B2 storage) | the off-server copy of the hosted instance's backups | an encrypted copy of everything the hosted instance holds, encrypted before it leaves the server, which Backblaze cannot read |
| **Resend** | sends the hosted instance's mail | your email address and each mail's plain-text body: a one-time sign-in, recovery or confirmation code (and a link on the hosted instance's own address that carries the same code), a code for your account page, or a notice that something about your account changed — it was recovered, a device key was added, your recovery codes were replaced, a recovery address was removed or your username was set or changed (the name itself is not in the mail) — with when. A notice of a breach would come this way too. It keeps sent mail, body included, for 30 days |
| **The AI model service: OpenRouter**, which the hosted instance names when you agree to it | write-ups, and the AI pacer and the AI bots during a ride; never a picture or a re-plan, which this app asks only of a model on an instance's own machine | only what a write-up you asked for sends, or a ride with the AI pacer or AI bots you switched on and agreed to, after you agreed to that service: a ride's numbers and the parts of your history the model looks up, or, for the AI pacer, the ride as it stands at its start and then about once every 30 to 60 seconds — your power per kilogram, cadence and heart rate — or, for the AI bots, the race as it stands about once a second — your place in it — masked. Called with **zero data retention**: the service, and the company it picks to run the model, are to delete what they are sent once they have answered. The exception is a request that automatic safety checks flag, or that the law says must be kept: that may be kept, and people may read it. OpenRouter also sorts a small sample of requests by topic, for its own public figures, and says it keeps nothing with that which shows whose request it was |
| **Paddle**, the seller of the paid plan | none yet: **no checkout is open**, and none opens until the owner records a decision to open one | if a paid plan opens: a payer's email address, payment details and country, which it needs as the seller, and an opaque reference; never a ride |
| **Cloudflare** | answers the lookup of the hosted instance's name (DNS) only | none of your requests: the connection does not pass through Cloudflare |
| **Grafana Cloud, healthchecks.io and Better Stack** | watch the server from outside and alert the owner | no rider's data: the server's own numbers, whether its jobs ran, and whether it answers |
| **ntfy**, a push service | carries the server's alerts to the owner's phone, including one when somebody signs in to the server itself or to its admin pages, one when a report or a notice comes in, and one when the admin pages have shown many riders' details | no rider's data: fixed sentences that never say who or what an alert is about |

The server runs **no error tracker** that records requests and **no tool that bans internet
addresses by reading logs**, because either would keep the internet address this policy says the
project's servers hold in memory only.

**How long it keeps things.** What you sync, until you delete it on your device and sync, or delete
your account. The evidence of your consent — when, and which version — for as long as your account is
kept, and it goes with your account. Your email address, until you clear it or delete your account.
If your account used any of a new account's free write-ups, the hosted instance also keeps, for as
long as it runs, a fingerprint of each email address your account held when it used them or when it
was erased — a hash made with a key the server keeps, never the address itself — and how many were
used, and nothing else: not your account, not when, and not what was written
([#3987](https://github.com/openzigs/onyourleft/issues/3987)). It is kept after your account is
erased, so that a new account confirming the same address does not get them again. Anyone holding
the server's database could check an address they already know against it, and learn only whether
it used any free write-ups there, and how many.

An erased account is gone from the hosted instance at once, and from every backup the project keeps
within 30 days; the server's host keeps its own automatic backup of the server for the time its plan
keeps it. Everything else is as the instance table above says.

**Your rights there.** You can see and take a copy of what it holds (the account export), correct
what you gave it (your name, your address), have it deleted (*Delete my account on this instance*),
and withdraw your consent, which means deleting your account there, since it may keep none of your
health data without it. If you cannot use the app, write to the address on its legal page (`/legal`).
We answer within 45 days, and you can appeal a refusal; the
[Consumer Health Data page](hosted/consumer-health-data.md) says how.

**If something goes wrong.** If somebody gets at riders' data on the hosted instance who should not
have, we tell each affected rider, and the US Federal Trade Commission, without unreasonable delay
and within 60 days at most, as its Health Breach Notification Rule asks, and sooner where a state's
law asks for less time ([breach notification](hosted/breach-notification.md)).

## Scanning a code with this device's camera

When you connect to an instance you can scan its code with this device's camera instead of pasting
it: the instance's card, an invite, a code that adds this device, or the owner's claim code. The
first time, where you pressed **Scan a code**, the app says this and asks before any camera is
asked for:

> The camera is used only to read this code, and it goes off as soon as the code is read or you close the scanner. No picture is kept or sent anywhere, and nothing on the Camera screen is switched on.

- **What the camera is used for:** finding the code in what it sees, on this device. You see what
  the camera sees while you aim, and the "Camera on" sign shows for as long as it is on.
- **What is kept or sent:** nothing of the picture. What is read is the code's text, and that is
  handled exactly as if you had pasted it.
- **What you agreed to:** reading codes, and nothing else. It is a separate, narrower yes than the
  one the Camera page asks for. It does not turn on that page's camera, the side camera, keeping
  pictures or sending them anywhere, and the Camera page still asks before any of those. The app
  remembers this yes only until you close it or reload the page. If you have already agreed on the
  Camera page, you are not asked again.
- **If you say "Not now":** no camera is asked for, and pasting the code works the same.

## A second phone you pair as a side camera

If you set up a spare phone on a tripod as a side camera, the tablet and the phone talk to each other
directly, over your own Wi-Fi.

- **How they are paired:** you scan a code on the tablet with the phone's camera, and a code on the
  phone with the tablet's camera. Nothing else carries the pairing — no server of ours, no account,
  and no third-party service. The pictures the two cameras see while scanning are read for the code
  and thrown away at once.
- **What crosses:** the tablet's *start* and *stop*, and the phone's word for where it is — framing,
  filming or stopped, and why it stopped. **While the phone is filming, about five small pictures a
  second go from the phone to the tablet**, each carrying a number and how long after filming began
  it was taken, and nothing else. Each is re-encoded from its pixels on the phone, so it carries no
  location or device metadata. Not your rides, not your position, not your heart rate, not a name,
  and not the time of day.
- **What the tablet does with a picture:** a pose model running on the tablet itself looks at it.
  **While you have the side camera's view on — while you set the camera up and, if you leave the
  view on, during a ride — the tablet shows the picture on its screen**, with an outline of where
  the model found you, until the next picture replaces it. Then it is thrown away. The tablet
  remembers only whether you last had the view on or off during a ride. **No
  picture is saved on the tablet unless you press *Save snapshot*** (below), **and no picture is
  sent anywhere else** — not to us and not to any service — **unless you
  switched on sending the side camera's pictures to a computer of your own**, in which case each
  one goes to that computer instead of the tablet's model, as described under **Pictures sent to
  your own computer** below, and is still not kept on the tablet — **or to your instance**, in
  which case about one a second goes there, sealed, as described under **Side-camera pictures sent
  to your instance** below, and is still not kept on the tablet. What is kept is where the model found your ear, shoulder, elbow, wrist, hip, knee,
  ankle, heel and toe in each picture: numbers, not a picture, held in the tablet's memory and gone
  when the app is closed. At the end of a session the tablet keeps two things
  on the device. **The report:** a few sentences about what changed between the start and the end
  of the session — whether your upper body was lower, your knee straighter at the bottom of the
  stroke, your elbow more bent, your head further forward, or you sat further back on the saddle —
  each worded as a possibility, with no numbers, saved with the ride the session filmed and shown
  on that ride's page. Nothing is ever said about side-to-side movement, because one camera from
  the side cannot see it. If no ride was recorded while the camera was filming, nothing is saved.
  **Where you were in the picture overall**, and whether that session's check found the camera
  where it was the time before — kept only when the check passed, or when there was nothing to
  check against yet, so that a camera that creeps a little each time is still noticed. Deleting a
  ride removes its report; erasing the device removes both; and the account export includes both.
- **A snapshot, when you press for one:** pressing *Save snapshot* keeps the one picture on the
  screen at that moment, with its outline, and nothing else. It is one picture for one press: there
  is no setting that keeps a ride's pictures. It is kept on this device with the ride it was taken
  in, and shown only on that ride's page, in a section that stays closed until you open it. It is
  never shown with where in the ride it was taken, or with any reading. A snapshot taken while you
  set up, before a ride, joins the next ride you save, and is thrown away if you save none. A
  snapshot stays on this device until you delete it, delete its ride, or erase the device. It is in
  the account export, and never in a ride you export or share. It is never sent to your own
  computer, to a service you chose, or to an instance.
- **Anyone near the tablet** can see the picture while the view is on, and anyone who opens a
  ride's snapshot section can see that ride's snapshots: the app has no sign-in and no lock of its
  own. **Anyone else in the room who is in the picture is shown too, and is in a snapshot you
  save.** The app cannot tell who is in a picture and does not try to hide anyone; the outline is
  drawn for one person only. If somebody else might walk behind you, point the camera so they will
  not be in it, or leave the camera off.
- **Screenshots:** in the Android app, screenshots, screen recordings and the app-switcher preview
  are blocked while a camera picture is on the screen — the side camera's view, a snapshot you
  opened, or a camera's own preview. **A browser cannot block them**, so in a browser a screenshot
  of the picture can be taken like any other.
- **The pose model** is Google's MediaPipe Pose Landmarker, and it is part of the app: it and the
  code that runs it are served from the app itself, never downloaded from Google. ⚠️ **That code
  contains a usage logger that would send Google a report** of how often the model ran and how long
  it took (not the pictures). **The app blocks it**: the model runs in a part of the app that is
  refused every connection except to the app itself, and the project's tests check that no request
  leaves.
- **What the phone keeps:** nothing. No picture, no numbers and no record of the pairing.
- **Where it goes:** from one of your devices to the other, directly. The app configures no relay
  and no address-discovery server of any kind, and it refuses a pairing code that names an address
  outside your own network. The link is encrypted, as every WebRTC data channel is.
- **What is remembered:** nothing. A pairing lasts one session. Either device ends it, and the next
  session is paired by scanning again.
- **Anyone on your Wi-Fi** cannot join the link without the codes, and cannot read what crosses it.
  They can see that your two devices are exchanging encrypted traffic.
- **If the phone loses touch with the tablet**, it keeps filming for up to 30 seconds, then stops.
  The phone tells you this before its camera is ever turned on.

## Pictures sent to your own computer

This is one of the two ways this app's own code sends **a picture** anywhere, and it is off until
you turn it on. The other is **Side-camera pictures sent to your instance**, below.

- **What is sent:** one still picture from the camera, and a fixed question written into the app.
  For a side camera's pictures the question asks where your ear, shoulder, elbow, wrist, hip, knee,
  ankle, heel and toe are in the picture, as numbers. Nothing else — not your rides, not your position, not your heart rate, not a name, not an
  identifier, and not a filename. The picture is re-encoded from its pixels when it is taken, so it
  carries no location or device metadata.
- **Where it goes:** to the one address you typed, and nowhere else. The app refuses an address
  that is not on your own network — a private address such as `192.168.…` or `10.…`, a name ending
  in `.local`, or the address your own encrypted network (such as a WireGuard-based one) gives your
  computer. It will not send a picture to a service on the internet, and it will not follow a
  redirect somewhere else.
- **When:** only when you press the button that sends it — **or, if you switched on sending the
  side camera's pictures there, continuously while the side camera is filming**: every picture it
  takes, about five a second, goes to your computer as it arrives, one at a time, with any that
  arrive while your computer is still busy thrown away unsent. That is a second switch on the Camera
  page, separate from the first and off until you turn it on, and it takes effect the next time you
  pair a side camera. Nothing is ever sent on a timer of the app's own, and nothing is sent when you
  have not switched it on.
- **How:** over your own network. Unless your computer's address starts with `https://`, the
  picture is **not encrypted on the way**, so anyone who can watch your home network could see it.
  In the Android app the picture is sent by the app itself rather than by the web page inside it,
  because Android's web view refuses a plain `http://` request from a secure page; so in the
  Android app the address must be your computer's private address **written as numbers** (such as
  `192.168.1.20`), and a name, or the tablet's own address, is refused before anything is sent.
  The app does not send it through any tunnel or relay service; one that can read what it carries —
  Cloudflare Tunnel is the example we have ruled out by name — would put a photograph of you, in
  your home, on somebody else's servers.
- **What happens to it afterwards:** on this device, the picture is thrown away once it has been
  sent, unless you turned on "keep the pictures from this ride". On your computer, that is up to
  your computer and the software you installed on it — this app cannot see or delete a copy there.
- **Anyone else in the room is in the picture.** The app says so before the camera is ever turned
  on, and does not try to detect or blur anybody.

To stop it, switch it off or press **Forget this computer** on the Camera page. Nothing is sent
afterwards — including from a side camera that is already filming, whose next picture is not sent
and whose pictures are then not looked at for the rest of that session. Forgetting the computer
also switches off sending the side camera's pictures to it. [How to set up a computer of your own](analysis-on-your-own-computer.md) says what to
install, and what the risk of a downloaded model file is to that computer.

The app sends a picture to a hosted AI service in one case only, described under **Side-camera
pictures sent to your instance** below: your instance sends it, to a service you hold your own key
for, after you agreed to that service by name. No such service is built in or suggested, and the
only name the app shows you is the address you stored your own key with.

## Side-camera pictures sent to your instance

**Off until you switch it on, and it needs an instance you are signed in to.** On the Camera page,
under *Your instance*, the app says:

> Your instance can look at the side camera’s pictures instead of this tablet. Nothing is sent until you switch it on here. Each picture is then sealed on this tablet so that only your instance can open it, sent to your instance, looked at by a model there, and not kept there: not in its database, not in a file and not in its logs. If the sealed connection is not available, no picture is sent.

and, beside the switch:

> While the side camera is filming, pictures of you leave this room, about one a second, and go to your instance instead of being looked at on this tablet. They are sealed before they leave, so nobody between this tablet and your instance can see them, including the tunnel service a home instance is reached through. That service can still see that something is being sent, how often and roughly how large. Your instance shows each picture to the model its operator set up on that machine, and does not keep it. That is a promise about the software this project publishes: whoever runs your instance controls that machine.

- **What is sent:** the side camera's pictures, one at a time and no more than about one a second,
  with any that arrive meanwhile thrown away unsent; which model to use; and nothing else. Not your
  rides, not your position, not your heart rate, not a name and not a filename. Each picture is
  re-encoded from its pixels when it is taken, so it carries no location or device metadata, and
  the tablet will not send one that does; your instance checks again and refuses one too.
- **Where it goes, and how:** to the instance you are signed in to, sealed on the tablet for that
  instance alone. Cloudflare, which carries the traffic to the project's own instance and to a home
  instance reached through its tunnel, carries each picture without being able to read it. It can
  still see that you are sending something to your instance, from which internet address, when,
  how often and roughly how large. The app has no way to send these pictures unsealed: with no
  card, or in a copy of the web app loaded from a website, none is sent.
- **What your instance does with it:** it shows the picture to a model and sends back where the
  model found your ear, shoulder, elbow, wrist, hip, knee, ankle, heel and toe, as numbers. It does
  not store the picture: it is not written to its database, to a file or to its logs, and it is
  gone when the answer has been sent. That is what the software this project publishes does; an
  instance is run by its operator, who controls that machine.
- **Which model:** the one your instance's operator set up on the instance's own machine or its own private network for
  pictures. If none is set up, your instance says so, no picture is looked at, and the Camera page
  tells you.
- **What the tablet keeps:** the same as when it looks at the pictures itself, described under **A
  second phone you pair as a side camera** above: numbers, not a picture.
- **It is for one instance.** What you switch on is for the instance you are signed in to at the
  time, which the switch names. If this device later signs in to a different instance, it is off
  there until you switch it on again. *Erase this device* forgets it with the sign-in.

**A hosted service, on your own key — a second switch, and a company.** If you hold your own key
for a hosted model service on your instance, you can let your instance send the side camera's
pictures on to that service instead of using its own model. The app first asks your instance which
service your key is for — that sends no picture — and then shows you this, with the service's
address in place of *the service*:

> This sends pictures of you to *the service*.
>
> If you turn this on, your instance sends each side-camera picture on to *the service*, the service your own key is for, using your key. That is a company that is not you and not us. What it does with your pictures, and how long it keeps them, is under its terms and not ours. We cannot see that, and we cannot delete them for you afterwards.
>
> “Not kept” is a promise about your instance only. It says nothing about *the service*.
>
> Your instance sends the picture and one fixed question, and nothing else: not your name, not your rides, not where you were.
>
> You do not need this. This tablet can look at the pictures itself, and so can the model on your instance. This is off, and it stays off until you turn it on.

- **What that service is sent:** the picture, and one fixed question written into the instance's
  software. Nothing else.
- **Whose key:** yours, and only yours. Your instance never uses its operator's key, or another
  rider's, for your pictures.
- **It is agreed to by name.** What you agree to is one service. If your key is later for a
  different service, your instance refuses the pictures until you have read and agreed to the new
  name, or withdrawn.
- **It is separate from a write-up.** Agreeing that a ride's numbers may go to a hosted service
  for an analysis does not agree to this, and this does not agree to that.
- **A model that cannot take pictures:** your instance says so, no more pictures are sent, and the
  Camera page tells you.
- **What we cannot do:** see what that service does with a picture, or delete it there.

To stop either, switch it off on the Camera page. Nothing is sent afterwards — including from a
side camera that is already filming, whose next picture is not sent and whose pictures are then
not looked at for the rest of that session. Switching off the first switch also withdraws what you
agreed to for the hosted service.

## A ride analysed on your instance

**A ride analysed on your instance, when you ask for an analysis.** When you press the button on a
ride's page, that ride's numbers go to your instance: heart rate, cadence and power, your weight and
watts per kilogram, your threshold power, if you set one, how long the ride lasted, its distance,
and each section's gradient and total climb, and how it went section by section. If the side camera
filmed the ride, and you agreed to the camera, it also gets how a few measurements of your riding
position changed between the start and the end of filming. Never a picture. Your instance writes the
analysis with a model on its own machine or its own private network, and the model may look up what is already on your
instance: short summaries of your recent rides, summaries of older rides, what you wrote about
your goals, your notes and documents, your saved workouts, and earlier write-ups. Nothing is sent
until you press the button. Once you have pressed it, the analysis can finish while the app is
closed.

**Before this version**, the app could send a ride's numbers itself, to a computer of your own or to
a service on a key kept on this device. It no longer can: the key it kept has been deleted from this
device, and a write-up is asked of your instance only.

- **How the model looks things up:** with the searchable copy your instance keeps of what you
  synced — your write-ups, ride summaries, goals, notes and documents — described under **An
  instance you connect to** above.
- **Where it goes, and how:** to the instance you connected, over the same connection as everything
  else the app sends it. On the way it is encrypted end to end to your instance, so Cloudflare,
  which carries the traffic to the project's own instance, sees only ciphertext.
- **What it is not sent:** not a picture, and nothing made from one beyond those few differences;
  not your name, not where you rode — no position, no height above sea level — and not when.
- **Which ride it is, only if you have synced it:** if you have already synced this ride with your
  instance, the app also sends the ride's id, which your instance already holds with the ride, so
  that when the model looks up your earlier rides your instance can tell it how many weeks before
  this ride each of them was. Naming it tells your instance which of the rides it holds the
  analysis is about, that ride's date included. A ride you have not synced is not synced for this:
  it is sent with no id, and the analysis then says nothing about how long ago your other rides
  were.
- **What your instance keeps:** the analysis job — the ride's numbers it was sent, its progress and
  the write-up as it was written. A job that ends without a write-up is deleted after 7 days. When one
  finishes, its progress is deleted after 7 days, and its write-up and the ride's numbers it was
  written from — the side camera's measurements included, if they were sent — are kept with your
  account until your account there is erased. Deleting the ride, here or on your instance, does not
  remove them. The write-up is in your account's export there, and the ride's numbers are not.
  For an analysis by a service you agreed to, your instance also keeps its record of what it sent
  the service, as long as it keeps the analysis, and that record is in the export: see
  **Questions your instance sends to a service you agreed to** below.
  Another of your devices shows the write-up once this device has synced the ride's write-up there.
  All of it is erased with your account there, which the instance's operator does when you ask, as
  described under **Deleting what an instance holds** above.
- **What the app keeps:** the write-up, only once it has passed this app's checks on what may be
  shown, saved with that ride on this device in place of any write-up it had before. If the
  write-up does not pass, is cancelled or does not finish, nothing is kept and an earlier write-up
  stays as it was. While it is being written, this device keeps only which job it is waiting for —
  never the ride's numbers or the model's words — so it can pick the job up when you open the ride
  again. That note is not in the account export, because it only lists analyses still in
  progress; it is removed when the analysis ends, when you delete the ride, or when you use *Erase
  everything*.
- **If you cancel:** your instance stops the analysis at its next step, and nothing of it is saved
  on this device.

## Questions your instance sends to a service you agreed to

This is the only way a ride analysed on your instance leaves it. It is **off until you agree**, and
it needs two things from you first, both on the Instance screen: your own key for a hosted model
service, stored on your instance, and your agreement to that service by its address. **The key is
always your own.** Whoever runs your instance cannot lend you theirs, and this app has none and
suggests no service.

This is what you are shown, beside the box you tick, with the service's address where this says
*the address you agreed to*:

> **This sends your ride, from your instance, to *the address you agreed to*.**
>
> If you agree, each time you ask for a ride analysis by this service, your instance sends that ride's numbers to *the address you agreed to*: your heart rate, cadence and power, your weight and watts per kilogram, your threshold power, if you set one, how long the ride lasted, its distance, and each section's gradient and total climb, and how it went section by section. If the side camera filmed the ride, it is also sent how a few measurements of your riding position changed between the start and the end of filming. While it writes, the model may look up more on your instance and be sent it: short summaries of your recent rides, summaries of older rides, what you wrote about your goals, your notes and documents, your saved workouts, and earlier write-ups. The model decides during the analysis which of these it looks up, so the app cannot list them in advance.
>
> That is a company or a computer that is not yours and not ours, and we cannot see what they do with it or how long they keep it. We cannot delete it for you afterwards. It sees your instance's internet address, not this device's.
>
> A ride analysis never sends it a picture — not a photograph of you, and nothing made from one. The ride's numbers carry no name, no place and no date. But what you wrote yourself can say anything, so this cannot promise that your name, where you ride or when is never sent. Before anything is sent, your instance masks e-mail addresses, phone numbers, links, street addresses, postcodes, coordinates, the names of your privacy zones and everything on your list of words to mask. Masking reduces what is sent; it does not guarantee that nothing personal gets through.
>
> So that your instance can mask, this device sends it your list of words to mask and your privacy zones — their names, where they are and how large — when you agree, and again each time you ask for a ride analysis by this service. They are sealed on the way, and your instance keeps them with your account. Your instance deletes them when you withdraw your agreement. It also deletes them when you remove your key, unless the operator's command set a key for your account: then they stay until you withdraw.
>
> Your key is held by your instance, encrypted, and is sent only to *the address you agreed to*. It is never sent back to this device and is never put in a file the app or your instance exports. Whoever runs your instance holds the secret your key is encrypted with, so they could read your key. If that is not you, only use a key you are willing to let them see.
>
> When you press 'Send a test question', your instance sends it one test question, containing none of your data, to check it answers.
>
> If the service's address changes, you are asked again before anything is sent to the new one.
>
> Your instance keeps a record of what it sends this service for each ride analysis — every request, after masking, and when — with that analysis, and you can read it on the ride's page. The side camera's measurements are not kept in it: it says only that they were sent. The record is in your account's export there, and is erased with the analysis.
>
> You do not need this. Everything else in the app works without it, and a model your instance runs on its own machine or its own private network can write the same analysis without sending anything to a service.
>
> This is off. It stays off until you agree, and you can withdraw it at any time.

- **Where it goes:** from your instance to the one address your consent names, which must start
  with `https://`. Your instance does not follow a redirect somewhere else.
- **The key:** held by your instance, encrypted at rest, and used only for what you asked your
  instance to send that service. It is erased with your account there, or when you press *Remove
  my key from my instance*. Whoever runs your instance holds the secret your key is encrypted
  with, so they could read your key. A key you paste is accepted only over the sealed connection
  from this app, never in plain text, and this device does not keep it.
- **Your agreement:** recorded by your instance, as the address you agreed to and when. It is not a
  switch on this device and it does not turn itself off: it stands until you untick the box. If
  you store a key for a different service, your instance withdraws it, and nothing is sent to the
  new service until you have read its address and agreed again.
- **Your list of words to mask and your privacy zones:** your instance masks with its own copy, so
  this device sends it one — sealed — when you agree, and again each time you ask for an analysis
  by the service, so that a word you added a minute ago is masked. If it cannot be sent, no
  analysis is asked for. Your instance keeps it with your account and in its export, and deletes
  it when you withdraw your agreement. It also deletes it when you remove your key, unless the
  operator's command set a key for your account: then it stays until you withdraw.
- **The test question:** two fixed sentences that say it is a connection test, on your key, to the
  address you agreed to. It carries no ride and nothing you wrote. Your instance tells the app only
  whether the service answered, never what it said.
- **The record of what was sent:** for each ride analysis by the service, your instance keeps
  every request it sent — the instructions, the ride's numbers and everything the model looked
  up, each after masking, and which tools the model called, by name only and not its own words —
  and when, so that you can read exactly what left your instance. If the side camera's measurements
  were sent, the record says that they were and does not keep them. It is kept with the analysis:
  with your account until your account there is erased when the analysis finished with a
  write-up, and for 7 days when it did not. It is in your account's export there. Press *Show
  what was sent to the service* below the write-up on the ride's page to read it; this device asks
  your instance for it only then, and keeps none of it. A write-up the model on your instance wrote
  sent nothing to a service, and its page says so.
- **What the service sees and keeps:** what it was sent, the model name, your key, and your
  instance's internet address. It is a company or a computer that is not yours and not ours; we
  cannot see what it does with the request or how long it keeps it, and we cannot delete it for
  you afterwards.
- **What this device keeps:** not the key. Only a note of which service your instance last said it
  holds both your key and your agreement for, so that a ride's page can offer the write-up without
  asking your instance first. It is not in the account export, and *Disconnect* and *Erase
  everything* remove it.
- **To stop it:** untick the box on the Instance screen. That withdraws your agreement and stops
  your instance sending anything to the service. Pressing *Remove my key from my instance* also
  stops it, unless the operator's command set a key for your account: then untick the box. Neither
  can recall what was already sent.

## Block summaries sent to your instance during a ride

**A heart-rate hold on its own sends nothing anywhere: it runs on this device.** A heart-rate hold
is a block of a workout that moves the power target to keep your heart rate in a range you chose,
to help you ride at the effort you chose. It needs no instance, and nothing about it leaves this
device unless you sync the ride afterwards.

**Re-plans during a ride are separate, and off unless you switch them on for that ride.** If you
are signed in to an instance and have set your own threshold power and threshold heart rate, the
workout panel on the Ride screen has a switch, *Re-plan during the ride*, when you choose a workout
with a trainer this app controls. It is off at the start of every ride. This is what you are shown
with it:

> **This sends a summary of each block you ride to your instance, during the ride.**
>
> While it is on, as each block of the workout begins, and never more often than every 3 minutes, this device sends your instance a summary of each block you have ridden so far: how long the block lasted, your mean and highest heart rate, how long your heart rate was inside the range you chose, your mean power as a share of your threshold power, your mean cadence, and how many times the target had to be eased. In a long workout with more blocks than fit in one request, only the most recent are sent.
>
> With it go the blocks of the workout as it stands and which one you are riding: the kind of each block, how long it lasts, how many times an interval repeats, its power targets as shares of your threshold power and, for a heart-rate hold, the range you chose in beats per minute. So do your workout goals: the kind of session, its length, the heart-rate range you chose and the heart rate you chose not to go above, both in beats per minute, the most power as a share of your threshold power, and whether you want to be asked how hard it feels. The time you want to spend in your range is not sent.
>
> It never sends a second-by-second recording, where you are, the date, your name, the workout's name, the labels of its blocks or a number of watts. It is sealed on this device so that only your instance can open it.
>
> Your instance asks a model on its own machine or its own private network whether to suggest one change to the blocks you have not ridden yet. The model may look up what you wrote about your goals and the blocks of your saved workouts, if you synced them. It answers with one change from a fixed list, or none: never with words, and never with a number of watts. None of it is sent on to a hosted service: this app asks only for the model on your instance's own machine or its own private network, whatever key you stored there.
>
> This device checks every suggestion against your workout goals and the workout you loaded, and works out every target itself. A change it accepts starts at the next block, never in the one you are riding, and you can press 'Keep the plan' before then. You can switch re-plans off while the workout runs, and nothing more is sent for that workout.
>
> Your instance keeps each request and its answer for 7 days. This device keeps each change it accepted or refused with the ride, and puts them in your account export. When you sync, they go with the ride to your instance, sealed, and to your other devices that sync with it.
>
> You do not need this. The workout and a heart-rate hold work without it, and without an instance.
>
> This is off. It is off at the start of every ride, and stays off until you switch it on for that ride.

- **What is sent:** one request each time, and this is the whole of it. The summaries: for each
  block you have ridden so far — or, in a long workout with more blocks than fit in one request,
  for the most recent of them — which block it was, how long it lasted, your mean and highest heart
  rate in beats per minute, the seconds your heart rate was inside the range you chose (for a
  heart-rate hold), your mean power as a share of your threshold power, your mean cadence, and how
  many times the target had to be eased. The workout's blocks as they stand: each one's kind, its
  length in seconds, how many times an interval repeats, its power targets as shares of your
  threshold power, and for a heart-rate hold the lowest and highest heart rate of the range you
  chose, in beats per minute. Which block you are riding. Your workout goals: the kind of session,
  its length, the lowest and highest heart rate of the range you chose, the heart rate you chose
  not to go above, the most power as a share of your threshold power, and whether you want to be
  asked how hard it feels — and not the time you want to spend in your range, which this app
  leaves out. Two counts this device keeps for the ride: how many times the plan has changed, and
  which request this is. And two fixed words that say it is a re-plan and that the model on your
  instance's own machine or its own private network is to answer it. Nothing else: there is no place in the request for
  anything more. No effort check-in is sent.
- **When:** during the ride, and only while the switch is on for that ride: as a block begins, and
  never less than 3 minutes after the last time. Nothing is sent before you switch it on, while the
  ride is paused, or after the ride ends.
  Once as the workout starts, it also sends a request that names no ride and carries only which
  model to use, so that the model is ready.
- **Switching it off:** while the workout runs, *Switch re-plans off* is beside *End workout*. From
  that press nothing more is sent for that workout, a request still out is cancelled, and a change
  that was waiting for the next block is dropped. It stays off for the rest of that workout: you
  switch it on again, if you want it, for the next one.
- **To whom:** the instance you connected, over the same connection as everything else the app
  sends it. It is encrypted end to end to your instance, so Cloudflare, which carries the traffic
  to the project's own instance, sees only ciphertext. It is never sent in plain text.
- **No hosted service:** this app asks only for the model on your instance's own machine or its own private network. It never
  asks a hosted service for a re-plan, and a key you stored on your instance is not used for one.
- **What comes back:** one change from a fixed list, with one reason from a fixed list, or nothing.
  No sentence a model wrote is shown or spoken: the sentence you read is this app's own. It gives
  the reason only when this device can see it in what it sent; otherwise it says the change alone.
- **Who decides:** this device. It refuses a suggestion that is late, that names the block you are
  riding, or that is outside your workout goals or the workout you loaded, and then the workout
  carries on as it was. If your instance cannot be reached, the workout carries on as it was.
- **What your instance keeps:** each request — the summaries, blocks and goals it was sent — and
  its answer, for 7 days. All of it is erased with your account there, which you can do from the
  app, or the instance's operator does when you ask, as described under **Deleting what an
  instance holds** above.
- **What this device keeps:** each change it accepted or refused, the rule that decided and the
  time, with the ride. It goes with the ride when you delete it, is in the account export, and
  *Erase everything* removes it. When you sync, it goes with the ride to your instance, sealed for
  that instance alone, which keeps it with your account and shows it to no other rider, and a sync
  brings it to your other devices. Delete the ride here and sync, and the instance deletes it too.

## On an iPhone or iPad

The iOS app, for iPhone and iPad, is built from the same web client as the Android app, and
everything this policy describes applies to it in the same way: what it keeps on the device, what
leaves it, when, and to whom. Only these are about Android alone: the sentences about Android's
backup, about blocking screenshots and the app-switcher preview, and about the app sending the
side camera's picture itself, in the Android app. What is different on an iPhone or iPad:

- **It does not ask for your location.** iOS does not need a location permission for a Bluetooth
  scan, so the iOS app asks only for Bluetooth, the camera when you turn it on, and, the first
  time it sends a picture to your own computer, the local network. It cannot read where your
  iPhone or iPad is. The positions a ride carries are the ones described under **Location**
  above.
- **Backups.** The iOS app does not ask iOS to leave what it keeps out of your device's backups, so
  an iCloud or computer backup of your iPhone or iPad may include it. To move your rides to a new
  device, use **Files → Take everything with you**, as above. In the Android and iOS apps this is one
  .zip file. Open it first, then import the ride files inside it.
- **The App Store's privacy label.** Apple's label lists what an app collects in Apple's sense:
  data that leaves the device and is kept for longer than it takes to answer the request. It lists,
  as **Data Linked to You** and for **App Functionality**: Coarse Location, Precise Location,
  Health, Fitness, Name, User ID, Email Address, Device ID, Photos or Videos, and Other User
  Content. Each leaves your device only as this policy describes: your internet address with a map
  request or a request to an instance, and the rest only when you connect to an instance and use
  what sends it. Email Address is the recovery address you may add on the Instance screen, or the
  address an instance that requires one asks for when you sign up. Coarse
  Location is that internet address. Apple counts an internet address as linked to you, because
  privacy law treats it as personal data, although we do not link Cloudflare's record of it to your
  rides or to any account. **No data is used to track you.** Apple's label has no place for data
  shared with someone else, so it does not show what Google Play's does: that your instance sends
  some of it on to a service you agreed to, as described under **Questions your instance sends to
  a service you agreed to** and **Side-camera pictures sent to your instance** above.

## What the app does not do

- No advertising, and no advertising identifier.
- The app contains no analytics, no telemetry, no crash reporting and no session recording.
- No third-party SDK is linked into the app for any of those. One library the app does include —
  Google's MediaPipe, which runs the side camera's pose model on your tablet — contains a usage
  logger, and the app blocks every request it would make (see **A second phone you pair as a side
  camera** above).
- We never sell your data. The only sharing is what your instance sends, at your request, to a
  service you hold your own key for and agreed to: a ride your instance sends, masked, to a service
  you hold your own key for and agreed to by its address, for an analysis you asked for — a ride's
  numbers and the parts of your history the model looks up (see **Questions your instance sends to
  a service you agreed to** above) — and the side camera's pictures, only if you have your instance
  send them on to a service you hold your own key for and agreed to by name (see **Side-camera
  pictures sent to your instance** above). On the project's hosted instance, the companies that run it
  for us receive what they need to, as its processors, and never buy it (see **The project's hosted
  instance** above). Nothing is transmitted to us or to anybody else except
  the pictures you choose to send to your own computer, what you send to an instance you choose to
  connect to — the side camera's pictures among it only if you switched that on — what that
  instance sends on to a service you agreed to, and the map tile requests described above, whose
  record our Cloudflare account can see for up to 7 days and which we neither use nor share; and, if you
  use the app as a web page, the requests for its own files, whose record we neither use nor share.
- No tracking across apps or sites.

## Deleting your data

Uninstalling the app removes everything it holds. Inside the app, **Files → Erase this device**
deletes every ride, route, segment, effort, workout and setting, every picture you kept — side-camera
snapshots included — and the signing key with them, and makes this device forget any instance it
was connected to, after you type a confirmation phrase. Deleting a ride deletes its snapshots with
it. The account export (**Files → Export everything**) includes every picture you kept,
snapshots included. In the Android and iOS apps this is one .zip file. Open it first, then import the
ride files inside it.

**Deleting one ride.** *Delete* on a ride, and *Discard this ride* on a ride the app was still
holding after it closed, move the ride to **Recently deleted**, at the foot of the Activities screen.
It stays there, on this device only, for 30 days, so a ride deleted by mistake can be brought back
whole; after that it is removed for good the next time the app is opened. *Delete for good* and
*Empty Recently deleted* remove it at once. While it is there it is not in your activities or totals,
not in the account export, and not synced; if it was synced before, the next sync deletes it on the
instance as it would any ride you delete. *Erase this device* removes it with everything else. Where
this policy says something goes with a ride when you delete it, it goes when the ride leaves Recently
deleted.

Some things an erase cannot reach, and the app says so before you press it: files you have already
exported, a copy of a ride you have already given to somebody, a picture you sent to your own
computer, which is a copy that computer holds, a ride's numbers this app sent, before this version,
to your own computer for a write-up, which is a copy that computer holds, a question or a ride's
numbers this app sent, before this version, to a service you chose on a key kept on this device,
which is a copy that service holds, a photograph your
instance sent on to a hosted service you agreed to, which is a copy that service holds, a ride's
numbers and the parts of your history your instance sent to a service you agreed to, which is a
copy that service holds, your account on an instance you connected to, and anything it received
or worked out for you — what you synced, the searchable copy it keeps for the analysis, the
analyses it wrote, any key of yours it holds, your agreement to a service, and your list of words
to mask, and your privacy zones (their names, where they are and how large) — which is a copy that instance holds and which you erase
from the Instance screen before you erase this device, or ask its operator to erase (see **Deleting
what an instance holds**), and Cloudflare's record of recent map requests —
your IP address, the time, and your device or browser type — which we cannot delete on request and
which ages out of what our Cloudflare account can see after 7 days; and, if you use the app as a web page,
its record of requests for the app's own files, which holds each file's name as well and which we
cannot delete on request.

**Asking us to delete what we hold.** What this project holds about you is your account on the
project's own instance or on its hosted instance, if you connected to either: its device keys, your name there and any earlier
names, your account id, which private rooms you made or joined, and
your results in any race you rode there — and, while a room you made is open, its route — and
everything you synced to it. Erasing your account there ends every room you made and deletes its route. Delete it yourself with
*Delete my account on this instance* on the Instance screen, signing in again first with *Recover my
account* if you lost your device, as the page at
<https://github.com/openzigs/onyourleft/blob/main/docs/delete-your-account.md> says; email
**privacy@openzigs.com** if you cannot sign in at all.
For the hosted instance, the address on its legal page (`/legal`) is the one to write to, and its
[Consumer Health Data page](hosted/consumer-health-data.md) says how a request is answered and how
to appeal a refusal.

## Children

The app is not directed at children. On its own it collects nothing from anybody, including them,
beyond the map tile requests described above, which you can turn off, and, where the app is used as a
web page, the requests for its own files. Public rooms on an instance
are for adults aged 18 or over only, as described under **An instance you connect to**, and the
project's hosted instance is for adults aged 18 or over only, as described under **The project's
hosted instance**.

## Changes to this policy

This file is version-controlled. Its history is the change log, and every change to it is a public
commit in the repository above. The date at the top is the date of the last substantive change.

## Contact

For a request to delete what the project's own instance holds, a notice of illegal content, or a
complaint, write to [privacy@openzigs.com](mailto:privacy@openzigs.com). Do not put a request about your own
data in a public issue.

For anything that is not personal, open an issue at <https://github.com/openzigs/onyourleft/issues>.
For anything that is a security or privacy **vulnerability**, use
[private vulnerability reporting](https://github.com/openzigs/onyourleft/security/advisories/new)
rather than a public issue — `SECURITY.md` says why.
