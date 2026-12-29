# ADR 0124: A hard daily ceiling on map requests, held by a Worker on the free plan

- **Status**: **Accepted, 2026-12-29**, by the maintainer, with Q-1 to Q-4 below answered as
  recommended. That does not switch it on: see _When it may be switched on_
- **Date**: 2026-12-29
- **Deciders**: the maintainer. That there is to be a hard daily ceiling is
  [#5060](https://github.com/openzigs/onyourleft/issues/5060)'s; the rest is the author's proposal, which they accepted
- **Issue**: [#5060](https://github.com/openzigs/onyourleft/issues/5060)
- **Number**: **0124**, given to it on #5060. 0123 is
  [#5059](https://github.com/openzigs/onyourleft/issues/5059)'s, the browser copy
- **Supersedes in part**: [ADR 0010](0010-map-tiles-and-routing.md) D-1's _Serving_ row, _"a custom
  domain on the bucket; the Worker **only if** …"_, and its open question 5. Everything else in ADR
  0010 stands. It gains one dated `## Amendments` pointer here ([ADR 0013](0013-adr-amendments.md))
- **Relates to**: [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-7 (no paid service),
  [ADR 0004](0004-privacy-and-location.md) D (no place in a message),
  [ADR 0116](0116-a-late-corridor-is-taken-up-while-the-ride-runs.md) (a late corridor)

## Context

The apps read their maps from one public bucket, straight from its custom domain. Reading is free up
to 10 million reads a month and **$0.36 a million** after that, with no limit anybody can set
([R2 pricing](https://developers.cloudflare.com/r2/pricing/), read 2026-12-29). A budget alert sends
an email and stops nothing. The archives are larger than the largest object Cloudflare's cache
holds on this plan, and every answer from the host reads `cf-cache-status: DYNAMIC` (2026-12-29), so
every request is a read.

| | Requests in a month | Bill for reads |
| --- | --- | --- |
| Ordinary use, 1 000 riders | about 0.5 million | $0 |
| One script, 1 000 a second, left running | about 2 600 million | **about $930** |
| The most the ceiling below allows | 3.1 million | **$0** |

The Workers Free plan answers **100 000 requests a day for the account**, starting again at midnight
UTC, and then stops ([limits](https://developers.cloudflare.com/workers/platform/limits/), read
2026-12-29). 100 000 × 31 days is 3.1 million, and one request here is at most one read, so the reads
stay inside the 10 million that cost nothing.

### What one rider asks for

Counted from the shipped readers and the archive's own directory, 2026-12-29:

| What they do | Requests |
| --- | --- |
| Look at one map | about 17 |
| A built-in route, the first time | 10 to 111, mean 60 |
| Their own 24 km route, the first time | about 59 |
| An open-world ride | 39 to start, then about 240 an hour |

At 30 map views a month each, 1 000 riders are about 17 000 requests on an ordinary day, and the
ceiling is reached at about **6 000**. The copy of the app that opens in a browser
(ADR 0123) spends the same allowance.

### What the app did when the host refused

Before this change, a refusal was not a state the app knew. Measured in its tests, against a host
that answers every request with 403:

- A two-hour open-world ride asked **1 116** times, for nothing.
- Choosing a route asked for every one of its tiles, up to 600.
- A route whose read was partly refused was kept on the device **with its holes, for good**.
- The ride map stayed empty until the app was restarted, even after the host answered again.
- A dead host left the planner's map blank with no word about why.

A ceiling makes that a daily possibility, so the app's half is part of this decision.

## Decision

### D-1 — A Worker on the free plan, in front of the map host

`apps/map-host` answers at the map host's own address, by a route in front of the bucket's custom
domain. **The route fails closed**: past the allowance Cloudflare answers with its own error 1027 and
never the bucket. Fail _open_, the other setting, sends the request to the bucket to be billed, so it
is no ceiling at all. The route is made by hand, because no configuration file can state its mode.

The account stays on the Workers **Free** plan. The Paid plan has no daily stop. It can be given a
[spending limit](https://developers.cloudflare.com/workers/platform/spend-management/) (read
2026-12-29), which is looser: see _What to do as the app grows_.

### D-2 — What the Worker answers

1. `GET` and `HEAD`, and the browser's `OPTIONS` before them. Anything else is a 405.
2. Only the files a shipped app names: the two archives, and the routing graph's release with the
   whole database and notice the ODbL asks to be offered. Anything else is a 404. An older archive
   that no release from 0.9.0 on names is not answered.
3. One range of an archive, of at most **4 MiB**, which is the most the apps' readers ask for; the
   longest that exists in either archive is 0.35 MB. No whole archive.
4. Refusals 1 to 3 never touch the bucket. They do spend one of the day's requests.
5. The bytes, the status and the headers an installed app relies on are the bucket's own: `ETag`,
   `Last-Modified`, `Content-Range`, and the CORS headers, which allow every origin. The iOS app, the
   Android app and the browser copy each have a different one, and the map is public data.
6. It writes no log, keeps no record, sets no cookie and adds no identifier, and its configuration
   switches the platform's own request log off, which is on by default for a new Worker.

### D-3 — No cache

Cloudflare counts a request that a cache answers, so **no cache can raise the ceiling**. It could only
save reads, which D-1 already keeps inside the free ones. Measured on a local run of the Worker under
`workerd`, from real range traces, 100 riders at one data centre:

| 100 riders each | Requests, all of them counted | Reads, no cache | Reads, with a cache |
| --- | --- | --- | --- |
| look at a map near home | 1 700 | 1 700 | 115 |
| ride a built-in route | 5 801 | 5 801 | 579 |
| ride a route of their own | 5 943 | 5 943 | 3 070 |
| ride the open world for an hour, in one city | 27 988 | 27 988 | 3 060 |

One data centre is the best case; the real host has many. A cache would also be a copy of what somebody
looked at, for no gain. If the account ever pays by the read, this table is the reason to look again.

### D-4 — What the app does when the map host refuses

One gate per host, `apps/web/src/map/map-host.ts`, which the map, the towns, the terrain and the road
router all go through.

1. **A 403 or a 429 closes it at once.** A server error, a network failure or ten seconds of silence is
   tried at most three times, half a second and then a second apart, and then closes it. The gate
   keeps those ten seconds itself and stops the request. The ride map's reader reports a read only when
   all of it is in, and its reads share one connection, so each gets one second more for every 8 KB
   that it and the reads under way beside it ask for, up to a minute in all. So a slow connection is not
   taken for a silent host, and a host that falls silent while a view of tiles loads can take that
   minute to be found out. An error 1027
   page has no CORS header, so a browser shows the app a network failure; both forms are tested.
2. **While it is closed nothing is asked.** After a minute one request is let through as a trial. If it
   fails, the pause doubles, up to 30 minutes for a refusal and 5 for a failure, each made longer
   by a random part of up to half, so that every app does not come back at the same moment. If it is answered, everything opens.
   The road router's engine makes its own requests, so it is not the trial: a leg waits for one that is
   out, then is routed, one leg at a time, and tells the gate what it found. If no other reader is
   asking, that leg is the first to try the host again, with the engine's own three tries.
3. **The ride goes on**, with the scenery the app draws without map data, and any town already read.
4. **The rider is told once**, in the ride's own message place or at the top of the page, and not again
   until the app is started again.
5. A route's read that was cut short is ridden and not kept: by a refusal, a lost connection, a tile
   that took too long, or an answer that was not the bytes asked for. The chooser says that some of the map could not be loaded, and the next time the
   route is chosen it is read again.
6. An app whose device says it has no network is not a host refusing. It says what it always said.
   **On Android this does not hold**: the app's WebView says it is online with no network at all
   (validation 0002, Part P), so a lost connection is taken there for a failing host. The rider is told
   the map isn't available, and after the network is back the map can wait out the rest of a pause:
   5 minutes and the random half at most. The ride goes on.

Apps already installed do not have this. They ask as they do now, get the same bytes from the same
addresses, and at the ceiling draw what they draw today when the host cannot be reached.

### When it may be switched on

**Only on the maintainer's word, given at the time.** Accepting this ADR and merging its code are not
that word. **And not before most riders have a release with D-4 in it.** 0.9.0 and 0.10.0 show no
message when the host refuses, and they keep a route's map that was read in part, with its gaps, so a
day at the ceiling would leave those gaps on riders' devices after the day is over.

## Consequences

**What is given up.** On a day that reaches 100 000, new streets, scenery, terrain and road routing
stop for everybody until midnight UTC, which is 7 in the evening in New York in winter. **Anybody can cause
that day on purpose**: 100 000 requests is a few minutes for one script, and a refused path counts
too. That is the trade: today such a script costs money and riders notice nothing; after this it
costs no money and riders lose the map for the rest of the day. Rides, recording, trainer control and
everything already on the device are not touched.

**The allowance is shared.** It belongs to the account, so any other Worker, and any Pages site that
runs Functions, stops when maps spend it, and the other way round. In this repository nothing else
runs as a Worker: the browser copy is plain files, which are not counted, and a home instance is
reached by a tunnel, which is not a Worker. **What else is in the account was not looked at**; the
page's first step is to look.

**There must be no second door.** The bucket's development address stays disabled and no other custom
domain is connected to it. Its S3 address needs a key. These are the maintainer's to check, and the
page says where.

**The privacy policy stays true, word for word.** Cloudflare's record of a request to the host is the
one it already keeps, for up to 7 days. The Worker adds none, and its metrics are counts. The
release checklist gains one line: the Worker's log is still off.

**A new map file must be listed in the Worker before it is uploaded**, because the upload checks read
it back from the public address. `apps/map-host/src/archives.test.ts` fails when the app names a file
the Worker does not.

### What to do as the app grows

Ordinary days past 50 000 are the time to choose, not the day the maps stop. In order of cost: a
second free account for the maps alone; the Workers Paid plan, $5 a month with 10 million requests
and no daily ceiling, with a spending limit, a cache (D-3) and a rate limit; fewer requests per map in
the app.

A Workers spending limit refuses new requests, with error 1103, once the month's Worker charges reach
an amount the maintainer sets. A refused request does not reach the bucket, so with this Worker in
front it holds the reads down too. It is not the ceiling chosen here, for three reasons Cloudflare's
page gives: it covers the Workers' own charges and not R2's; it is _"not an exact maximum bill"_,
because blocking takes time; and once reached it lasts until the next billing period, not until
midnight.

### What was considered and not chosen

- **A budget alert.** It reports a bill and does not stop one.
- **A cache rule on the custom domain.** The archives are larger than the cache's largest object.
- **The free plan's one rate-limiting rule.** It counts each address over 10 seconds, so it slows one
  script and is no daily ceiling. Q-3 is whether to add it.
- **The Workers Paid plan now, with a spending limit.** It costs money, and swaps a daily stop for a
  looser monthly one.
- **A signed or secret address.** The apps are open source and installed copies cannot learn it.

## Not established

- **Which status Cloudflare sends with error 1027.** Its pages do not say. The app is tested with a
  429, with a 403, and with an answer a browser hides from it, so it does not depend on it.
- **That a route comes before a bucket's custom domain** is reported by others who run one and is not
  in Cloudflare's pages. The page's check proves it either way, in the minute after the switch.
- **What a later deploy does to a route made by hand.** Not documented, so the page says to look.
- Nothing here has run at Cloudflare. The Worker ran on this computer, under `workerd`.

## Questions for the maintainer, all answered as recommended on 2026-12-29

- **Q-1. Is losing the map for the rest of a UTC day acceptable, for everybody, including on a day
  somebody spends it on purpose?** _Recommended: yes._ It cannot cost money, a ride goes on, and it is
  undone in a minute. **Answer: yes.**
- **Q-2. Do the maps share the account's allowance with whatever else is there?** _Recommended: yes,
  if nothing else in the account must stay up; otherwise a second free account for one of them._
  **Answer: yes, on that condition.**
- **Q-3. Add the free rate-limiting rule as well?** _Recommended: not at first._ A club behind one
  address could meet it, and the ceiling already holds the bill. Add it if a script ever spends a day.
  **Answer: not at first.**
- **Q-4. Are the two sentences a rider reads right?** _Recommended: as drafted._ On a page: "The map
  isn’t available right now, so streets and scenery may be missing. You can still ride, and the app
  will try again later." In a ride: "The map isn’t available right now, so new streets and scenery
  won’t load. Your ride carries on, and the app will try again later." **Answer: yes, exactly as
  drafted.**
