# ADR 0123: A full copy of the app opens in a browser, at a permanent address on Cloudflare Pages

- **Status**: **Accepted, 2026-12-29**, by the maintainer, who took the recommendation on each of
  [the questions](#questions-for-the-maintainer)
- **Date**: 2026-12-29
- **Deciders**: **the maintainer**
- **Issue**: [#5059](https://github.com/openzigs/onyourleft/issues/5059)
- **Number**: **0123**, the next free number in the three numbering records on 2026-12-29
- **Supersedes**: nothing
- **Relates to**: [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3 (nothing starts to need an instance)
  and D-7 (no paid service);
  [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-11 (which copies of the app are
  offered encrypted features); [ADR 0024](0024-offline-and-caching-posture.md) and
  [ADR 0027](0027-a-tab-left-behind-by-another-tabs-update.md) (the service worker and updates);
  [ADR 0003](0003-platform-support-matrix.md) D-7 (what a browser without Bluetooth is told);
  [ADR 0026](0026-realistic-game-world.md) D-7 (what is not precached);
  [ADR 0056](0056-the-demos-shipped-map-under-odbl.md) (the demo, which is not this)

## Context

The app reaches riders as an Android app, an iOS app and a direct download. A rider at a computer with
a trainer has none of those, and Chrome and Edge on a computer can pair a trainer. The client is a
static page already: everything that works with no instance works from a directory of files.

What is new is that riders would keep their rides at an address of ours. A browser keeps a page's
storage by its **origin**, so the address is part of where the rides are.

## Decision

### D-1: the address is permanent, is the app's alone, and is set in one place

1. **One origin, for good: `https://onyourleft.openzigs.com`.** Decided by the maintainer on 2026-12-29
   ([#5059](https://github.com/openzigs/onyourleft/issues/5059#issuecomment-8188267367)), in place of
   `ride.openzigs.com`, which they had named earlier that day. Moving the copy to another address would leave every rider's rides at the
   old one, where the new page cannot read them. An address that has been published is not changed; if it ever
   must be, the old one keeps serving the app, with a way to export.
2. **Shared with nothing.** Not with the demo, not with the website, not under a path of either. A
   page on the same origin could read the rides, and *clear this site's data* on one would delete
   the other's.
3. **Set in one place: the Pages project's custom domain.** Nothing in this repository holds the
   address or reads it: the build uses paths, the page uses its own origin, and the project is named only in the maintainer's upload. The address is written down here and in
   [`docs/web-app.md`](../web-app.md), for people.
4. ⚠️ **`<project>.pages.dev` and each upload's own preview address are other origins**, and a ride
   recorded at one stays there. Riders are never given one, and the project's own is redirected to
   the real address before anybody is told of it ([`docs/web-app.md`](../web-app.md)).

### D-2: the host is Cloudflare Pages, on its free plan

Read on 2026-12-29. The build is 127 MB in about 470 files, its largest 13.8 MB.

| | Cloudflare Pages, free | GitHub Pages |
|---|---|---|
| Response headers of our own | **Yes**, a `_headers` file: 100 rules, 2,000 characters a line ([source](https://developers.cloudflare.com/pages/configuration/headers/)) | **No.** We found no setting for one in its documentation, and its users ask for one ([discussion 54257](https://github.com/orgs/community/discussions/54257)). A `<meta>` policy cannot carry `frame-ancestors`, and does not cover a worker's own script |
| Files | 20,000 a site ([source](https://developers.cloudflare.com/pages/platform/limits/)) | no number given |
| One file | 25 MiB ([source](https://developers.cloudflare.com/pages/platform/limits/)) | no number given on its limits page |
| Whole site | no number given | 1 GB ([source](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)) |
| Traffic | *"requests to static assets are free and unlimited"* ([source](https://developers.cloudflare.com/pages/functions/pricing/)) | a soft limit of 100 GB a month ([source](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)) |
| Origin | the project's own | this repository's is already the demo's, so it would need a second repository (D-1.2) |

A rider who loads the realistic world fetches up to about 80 MB once, so 100 GB is somewhere above a
thousand first visits a month. The headers decide it on their own.

**Nothing is paid for** (ADR 0036 D-7): no function runs, and the domain is one the maintainer has.

### D-3: the headers, and what each is for

`tools/web-app/pages-headers.ts` writes them, and the browser gate serves the built files under them.

- **`script-src 'self' 'wasm-unsafe-eval'` and one hash.** Scripts of this origin; WebAssembly, for the
  textures, the pose model and the router; and the inline script that picks the palette before the
  first paint, by the hash of its text, worked out from the page that was built.
- **`connect-src` names schemes, not hosts**: `https:` and `http:`. A rider types
  the address of the computer that looks at their camera's pictures, which may be a plain `http:` address
  on their own network, and a list of hosts would break that. There is no `wss:` or `ws:`, because only a
  room opens a socket and this copy offers none (D-7). ⚠️ So this header does **not** say where the
  app may send things. `no-network.test.ts` does, in the code, and it is unchanged.
- **`worker-src 'self' blob:`**, because the texture loader starts its workers from text it holds.
- **`style-src 'unsafe-inline'`**, because the dialog component writes a `<style>` while one is open.
- **`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `frame-src 'none'`**: the app
  is in nobody's frame and holds none. A frame could lay a page of its own over a control that sets a trainer's resistance.
- **`Permissions-Policy`** refuses geolocation, the microphone, payment, USB, serial, HID and MIDI,
  which the app never asks for. Bluetooth and the camera are left to the page's own prompt.
- **`Referrer-Policy: no-referrer`**, so the tile host is not told the page.
- **`Cache-Control`**: a day for files whose name changes with their bytes, those of `assets/`, `light/`,
  `routing/` and `pose/` and the two sets of D-6, and not a year, because a rule
  matches a path and a missing file's 404 may carry it too (not documented by Cloudflare, not checked): a
  file put back is then found within the day. `no-cache` for the document and
  the service worker, which is how a new version is found. `no-transform` on both, so that the host
  does not write a script of its own into the page.

### D-4: no `'unsafe-eval'`, so the texture transcoder is rewritten in two places

One file in the build made functions out of text: `basis_transcoder.js`, which three vendors, at two
places. The maintainer admitted `'unsafe-eval'` for the demo page only (#1683), a page that holds
nothing of anybody's. This page holds rides. So in this build alone the two places are closures that
do the same (`tools/web-app/transcoder-without-eval.ts`): the build fails if either is not found word
for word, and a test compares the bytes both files make of committed textures. The file is
Apache-2.0 and says at its head that it was changed (section 4(b)). The apps, the demo and an
instance ship the file three vendors, unchanged.

### D-5: a workflow started by hand builds a tagged release, and the maintainer uploads it

`.github/workflows/web-app-release.yml` runs from `main` only, on `workflow_dispatch` only. It takes
a tag `vX.Y.Z` that is on `main` and names the version the app says it is there, builds it, and keeps the
result as the run's artifact. The maintainer uploads that with one command, from their own computer
(`docs/web-app.md`). Being on the web is a decision each time, not something a tag does.

⚠️ **#5059 asks for a workflow that publishes, and this one stops short of that.** Section 5 of the hosted
deploy rules (`docs/agents/instance.md`), decided by the maintainer on 2026-12-04, says that *"no workflow gains a deploy credential of
any kind, a deploy step or a hostname"* and that it binds every change; `deploy.test.sh` enforces it
and refuses a Cloudflare token by name. The rule was written for the server that holds riders' data,
and this is a directory of files that are public already. But whoever holds the token can replace the page,
and a replaced page could read the rides in any browser that opens it. Whether to make an exception is
the maintainer's to say, not this ADR's to assume.

If they do: a second job, in an environment that only `main` can reach and that the maintainer
approves each time, which checks out nothing, takes the artifact and holds a token for *Cloudflare Pages:
Edit* and nothing else; and the exception written in section 5 and in the test, by name.

### D-6: a new version never changes the app under a ride

1. **A page with a service worker** keeps the whole version it installed. A new one waits, is offered
   only when no ride is in progress, and is otherwise taken up on the next start (ADR 0024 D-3, ADR
   0027). Nothing here changes that.
2. **A page without one yet**, a first visit whose install is not finished, or one another tab
   updated, still asks the host for its own files. A static host replaces the whole site at once, so
   **each release is published with every file of the earlier ones that it does not have itself**
   (`web-app:carry-over`). The workflow builds those releases again from their tags. ⚠️ Cloudflare
   may keep an old file for a week, or not: *"Assets have a time-to-live (TTL) of one week but can
   also disappear at any time"* ([source](https://developers.cloudflare.com/pages/configuration/serving-pages/)),
   so it is not relied on.
3. **Files fetched by a lasting name** and not precached, the realistic world's and the pose model,
   are put in a directory named by a digest of what is in it, so an old page cannot be given a new
   file under a name it knows.
4. **A missing file is a 404**, with `404.html`. Without that file Pages answers with the document,
   and an old page would run HTML as a script.
5. **An install that straddles a publication is refused.** The service worker checks that the
   document it cached asks only for scripts it cached too. This one is in every build, because an instance's
   page can be replaced in the same way.

### D-7: what the page tells a rider

In this copy alone, Home says that rides are kept in this browser and copied to no other, and that
clearing its browsing data deletes them, with the way to a copy.
Home also says, in a browser with no Bluetooth, that it cannot reach a trainer, what does work, and where the two apps are. The browser is asked to keep the storage, as it
already was (ADR 0024 D-5). About says which copy it is and its version, and links that version's source.

**This copy offers no instance, and makes no request to one.** A page loaded from a website is offered
no encrypted feature ([ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-11), and an
instance that holds keys signs a rider in only by an encrypted request. Every instance set up the documented way
holds keys, and so does the project's own, so this copy could sign in to none of them, and rooms, sync,
invitations and write-ups would each be refused after the rider had typed an address. So:

- `shell/offered.ts` offers no instance in this copy, as it does on iOS: the Instance, Moderation and Operate
  screens, rooms, AI analysis and their settings and links are not there, and the address of one of those screens
  says why not. The side camera stays, because it needs no instance. About says: *"This copy in a browser cannot
  connect to a server, so riding with other people is not offered here."*
- A browser that already holds a sign-in at this address gets nothing built over it: `signInStorage`
  (`sign-in-ports.ts`) answers none here. *Erase everything* still removes it, except
  where the browser holds nothing else to erase ([#5097](https://github.com/openzigs/onyourleft/issues/5097)).
- `instance/instance-transport.ts`, the one module that reaches an instance, refuses in this copy before it
  sends a request or opens a socket. `no-server-in-this-copy.a11y.test.tsx` holds that, and reads every screen
  of this copy for a word that points at a server.

Nothing that works with no instance is lost. To offer it later, a decision must first supersede or narrow ADR 0047
D-11 for a page at our own address. Then the entry in `offered.ts`, the refusal in `instance-transport.ts`, the
socket schemes of D-3 and the words above change:
[#5094](https://github.com/openzigs/onyourleft/issues/5094).

### D-8: what the host sees, and the privacy policy

Cloudflare answers each request for a file, so it sees an IP address, the time, the browser's type
and the file's name. Most files come once, in a set that is the same for everybody. These do not, and
each says something:

| Asked for | What it shows |
|---|---|
| `light/<route>/…`, a stretch at a time | Which built-in route is ridden, when, and roughly how far along. Also whether its trees are bare, which the date says already |
| `realistic/…/aero_bike_paint_a`, `_b` or `_c` | The bicycle paint chosen in Settings |
| The rest of `realistic/`, `pose/`, `routing/` | That the realistic world, the side camera's analysis or a route that follows roads is used |
| `assets/…`, until the service worker has its copy, or where the browser allows none | Which parts of the app are opened |

**The rider drawn is not among them.** One choice in Settings sets the rider and the sex that calories
are worked out with, and that stays on the device (the maintainer's ruling of 2026-11-20). The realistic world
brings `rider.glb` for everybody. In this copy alone each ride in it also asks for `rider_female.glb`
at its start, whoever it draws, and a ride that draws her never asks again. It costs a rider who does not
draw her one file of 464 KB, beside a world of about 33 MB. The ride does not wait for the file and rides on without it.

Every file in the table is named by its contents, so a browser that still has it does not ask for it again
within the day (D-3): on 2026-12-29 a second ride of the Central Park loop asked for none of its light. **The
exceptions are the document and the service worker**, which are asked about at every visit, the document until the
service worker holds its copy. A file with a lasting name, such as an icon or a sound, is
asked about in the same way until then. A browser may
drop a file sooner, to make room. No ride, place on the earth or
heart rate is in any of them, no form is posted, and the app sets no cookie. The policy's words for it are in this ADR's pull request, and are not
merged without the maintainer's approval.

### D-9: what the map host is asked, and what a refusal does

The maintainer asked for this on #5059: *"Costs must not be able to run away."* The map host is
`tiles.openzigs.com`, an R2 bucket behind Cloudflare. It is not the page's host, and unlike the
page's files (D-2) its reads are counted: free to 10 million a month, then $0.36 a million
([`docs/cost-model.md`](../cost-model.md)). Egress is free.

**What asks it, and how often.** Measured on 2026-12-29: this build, served under its own headers, in
Chromium on a Mac, against the real host. One run, so read these as sizes and not as limits.

| What the rider does | Requests | Size |
|---|---|---|
| Opens the route planner | 4 | 117 KB |
| Zooms the planner in four times, then moves it three times | 14 | 581 KB |
| Draws a leg by hand, for its heights | 10 | 425 KB |
| Chooses a built-in route for the first time: its map, for the realistic world | 10 to 111, by route (Central Park loop 16, Kancamagus Highway 111) | 36 to 917 KB |
| Rides that route, for 40 s | **0** | |
| Chooses it again | **0**: its map is kept in the browser's storage | |
| Starts an open-world ride | 59 in the first 25 s | 1.1 MB |

- **A route ride asks for nothing while it is ridden.** Its map is read before it, at most 600 tiles
  however long the route, four at a time (ADR 0054). A read still running when the ride starts runs on.
- **An open-world ride asks as it goes**: new blocks on entering one, at most 20 tiles, and none that
  it has kept from an earlier ride (ADR 0090). This was read in the code and not measured.
- A leg that follows roads also reads the road graph's files. That was not measured.
- With *Map tiles* off in Settings, none of this is asked.

**What the caches absorb.**

- **The host's: nothing today.** Asked twice for the same range, the map, the heights and the road
  graph's manifest each answered `cf-cache-status: DYNAMIC` both times. So every request that leaves
  the browser is a counted read.
- **The browser's: some.** The two archives are sent with no `Cache-Control`, so what is kept is the
  browser's guess: the planner opened again took 2 of its 4 answers from the disk. ⚠️ **On Windows, count
  on none for the maps on a page**: there `pmtiles` asks Chrome and Edge not to store its answers
  (`FetchSource`, 4.5.0; read, not measured).
- **The app's own storage: all of a route's map**, and an open-world ride's blocks, until browsing
  data is cleared.

At 111 requests, the most a built-in route took, 10 million is about 90,000 first rides a month.
**What the app cannot bound is somebody who asks on purpose**, since the archives are public. Only a
limit at the host can, which is why the next part matters. Setting one is the maintainer's
([`docs/web-app.md`](../web-app.md)).

**If the host limits a visitor, the app says so, rides on and does not ask in a loop.** With every
request answered 429:

| Where | Requests | What the rider is told |
|---|---|---|
| A map on a page | 1, and none more when it is moved or the page is opened again, until the app is reloaded | Under the map: *"The map could not be loaded, so some or all of it is missing. To try again, close the app and open it again later."* New with this ADR; before it, the map was empty and nothing was said |
| A leg drawn on that map | 3, and none more in the next 8 s | The leg is a straight line, and says that the road map could not be loaded |
| A built-in route, chosen and ridden | 1 | *"Towns from map data: the map could not be loaded, so this ride is without them"*, and the ride starts |
| An open-world ride | 2 | *"The map round that start could not be read. Check the connection and choose the start again."* It needs the map, so it does not start |

`web-app.browser.spec.ts` holds the first and the third to those words and counts. A limit that sends no
cross-origin header reaches the app as a failed connection, and is treated the same.

⚠️ **Two cases are not said on the ride screen.** If the limit begins part-way through reading a
route's map, the tiles that came are used and kept, the others are the ordinary drawn scenery, and
that route is not read again. If it begins during an open-world ride, the ride goes on over what it
holds, and a block read in part is asked for again at most twice, at later crossings (ADR 0090).
Both were read in the code and not measured.

## Questions for the maintainer

**Answered on 2026-12-29: the recommendation was taken on all six.** Each publication still needs the maintainer's word.

1. **The host: Cloudflare Pages?** Recommended: yes (D-2).
2. **The two draft paragraphs of the privacy policy**, and the sentence that our Cloudflare account can
   see these requests. It gives no figure for how long, unlike the one for map tiles: Cloudflare documents
   none for a Pages project. Recommended: approve the words, and look in the dashboard before the first
   publication.
3. **May the workflow upload as well, as an exception to section 5 of the hosted deploy rules (D-5)?**
   Recommended: not for the first publications. Uploading by hand is one command, and no token that can replace the
   page is kept anywhere. Make the exception later if it becomes a chore.
4. **How many earlier releases to keep files for.** Recommended: the releases of the last 30 days.
   After a page has been open for longer than that its next view may not load, and it says so and offers a reload.
5. **Is this page the one to send riders to before it has had a ride with a real trainer?**
   Recommended: no. Publish it, ride it once at the real address, then link it.
6. **May this copy go out with no server (D-7)?** Recommended: yes. Riding alone, the trainer and every ride kept
   here work without one, and the page says so. Whether a page at our address may ever use the encrypted features is a
   decision on ADR 0047 D-11, and waits in [#5094](https://github.com/openzigs/onyourleft/issues/5094).

## Consequences

- A rider at a computer opens an address, pairs a trainer and rides. No account, no install.
- The address can never move. That is the largest cost, and it starts with the first rider.
- Each first ride of a mapped route is some tens of counted reads at the map host, and nothing there
  absorbs a repeat (D-9).
- Every rider's rides are one *clear browsing data* from gone, on a platform where people do that. The page says so.
  This copy connects to no instance (D-7), so an export is the only second copy.
- A fourth build to keep working. It is the product build in a mode, and the browser gate builds and rides it.
- Each publication is larger than the release, by what earlier ones had: up to 127 MB for each, far
  less where the realistic set is unchanged, and far under 20,000 files.
- A `three` that changes its transcoder stops this build until D-4's two places are looked at again.
- Whoever holds the Cloudflare account can replace the page that reads the rides. A
  store's review stands between that and the apps; nothing does here.

## What would make this ADR wrong

- Cloudflare ends the free plan's unlimited static requests, or stops reading `_headers`.
- Chrome or Edge begins to clear the storage of a site not visited for some days, as Safari does, so
  that "kept in this browser" stops being true for a rider who takes a week off.
- A published release's rebuild gives other names than it first had, so that what is carried over is
  not what a page asks for. On 2026-12-29 two builds of one tree were the same byte for byte.
- An old page fails after a publication although its files are there, because of a precached file that keeps its name and
  changed. The document, icons, sounds and label glyphs do; no script does.

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-29** — D-9's account of a host that limits a visitor describes the app before
  [ADR 0124](0124-a-hard-daily-ceiling-on-map-requests.md) D-4, which came to `main` first and now
  governs it, here as in the apps: the app says once that the map is not available, on a page or on the ride
  screen, stops asking, and tries again after a pause without being reloaded. The sentence under a map
  is left for a host that still answers and does not give some of the tiles. A route whose map was read in part is
  not kept, and is read again when it is next chosen. This entry is a pointer and decides nothing itself.
  ([#5059](https://github.com/openzigs/onyourleft/issues/5059))
- **2027-01-01** — **Settings asks the host for the picture of the rider.** On the maintainer's decision of
  that day ([#5305](https://github.com/openzigs/onyourleft/issues/5305)), the picture in Settings → You is the
  realistic rider on the realistic bicycle in a browser too, unless the realistic world is turned off. So D-8's
  table has one more occasion: opening that picture asks for the twelve files it is made of and the two of the
  texture transcoder, 6.1 MB, once in a day, and trying another paint asks for that paint's one or two maps. The host
  can therefore see that the picture was opened, and each paint that was tried. **The rider drawn is still not among
  what it sees**: the picture asks for `rider.glb` and `rider_female.glb` together, in that order, before anything
  that follows a choice, whoever is chosen and whether or not one of them fails; neither is asked for again
  while the picture is open. Nothing is asked for while a ride is recorded or paused. The files are a ride's
  own, at the same addresses, so a ride within the day does not fetch them again.
