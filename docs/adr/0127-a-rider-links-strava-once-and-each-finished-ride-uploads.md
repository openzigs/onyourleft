# ADR 0127: A rider links Strava once, and each finished ride uploads by itself

- **Status**: **Proposed**, 2026-12-30. It stays Proposed until the maintainer accepts it: it is a
  privacy, legal and security decision. **Until then nothing here is in force, and ADR 0009 stands
  whole**
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, who ruled on
  [#462](https://github.com/openzigs/onyourleft/issues/462) on 2026-12-29 that a rider links once and
  each finished ride then uploads by itself, with or without an instance, and on 2026-12-30 that
  building starts, to test on the maintainer's own account, with no other rider linked before Strava
  has answered. **Everything else here is the author's proposal**
- **Issue**: [#5106](https://github.com/openzigs/onyourleft/issues/5106). The code is
  [#5107](https://github.com/openzigs/onyourleft/issues/5107) and
  [#5108](https://github.com/openzigs/onyourleft/issues/5108)
- **Number**: **0127**, the next free number in the three numbering records on 2026-12-30; no open
  pull request claimed it
- **Would supersede in part**:
  - [ADR 0009](0009-clean-room-posture.md): **D1's premise**, for what is built on Strava's API;
    **L4**, for its API addresses alone; **L1** and **R3** point 3, for the link's own screens; and
    **R5**'s *"the only channel"* (D-1.5 lists each)
  - [ADR 0125](0125-a-button-may-name-the-service-a-ride-is-saved-for.md): **D-1**, which keeps the
    words *link* and *upload* out, and **D-3**'s *"makes no request to Strava, holds no key"*, both
    for a rider who has linked
  - [ADR 0036](0036-a-self-hostable-instance-server-now.md) **D-7**, for one subscription the
    publisher holds (D-1.4)
- **Relates to**: [ADR 0004](0004-privacy-and-location.md) D and E (coordinates in messages; a copy for a
  third party is trimmed), [ADR 0046](0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md)
  (the AI write-up), [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) (what a
  tunnel can read), [ADR 0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md) (the last
  carve-out from D-7), [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) (the hosted
  box), [ADR 0123](0123-a-copy-of-the-app-that-opens-in-a-browser.md) (the browser copy)

> **This is an engineering proposal written by engineers. It is not legal advice, and it draws no
> legal conclusion.** It says what the documents say and what this project would do about it.

## Context

A rider can send a ride to Strava today by pressing *Send to Strava*, saving a file and choosing it on
Strava's page (ADR 0125). Riders ask for what other apps do: link once and forget it.

That needs Strava's API. ADR 0009 rests on this project not using it, and names this exact change as
the thing that would make it wrong: *"That is a reversal of an owner decision and needs a superseding
ADR, not a PR."* This is that ADR.

### What was read, and how

All on **2026-12-30**, on public pages. **Nothing called Strava's API, and nobody signed up for it.**

| Document | Its own date |
| --- | --- |
| [API Agreement](https://www.strava.com/legal/api) | effective 2026-06-01, the edition ADR 0009 read |
| [API Policy](https://www.strava.com/legal/api_policy), part of the Agreement by its §1 | effective 2026-06-01, the same edition |
| [Terms of Service](https://www.strava.com/legal/terms) | effective **2026-09-28**. ADR 0009 read the edition of 2026-01-01, so that one has changed |
| [Brand guidelines](https://developers.strava.com/guidelines/) | revised 2025-09-29 |
| Developer pages: [authentication](https://developers.strava.com/docs/authentication/), [uploads](https://developers.strava.com/docs/uploads/), [reference](https://developers.strava.com/docs/reference/), [getting started](https://developers.strava.com/docs/getting-started/), [rate limits](https://developers.strava.com/docs/rate-limits/), [changelog](https://developers.strava.com/docs/changelog/) | undated; the changelog's newest entry is 2026-12-07 |

⚠️ **They were read through a tool that converts a page and answers questions about it.** Words in quotation
marks came back as quotations; everything else is a paraphrase, and a clause nobody asked about could be
missing. **Whoever accepts the Agreement must read all of it, and the Policy, themselves first.**

### What the documents say that shapes this

1. **The token exchange, every refresh and the revoke call need the client secret.** The page says it
   *"should never be shared"*. It does not mention PKCE, the method that lets an app with no server do
   this safely, and neither does the changelog. An open-source app cannot keep a secret, so something
   else has to hold it.
2. **An access token lasts six hours.** A refresh may return a new refresh token, and *"the older
   refresh token is invalidated immediately"*.
3. **`activity:write` covers uploading a file and asking how the upload went**, by the reference. It
   also lets the holder make activities and edit the ones the app can see. There is no narrower
   scope. A rider can untick any scope on Strava's page.
4. **A new app admits one athlete, its owner.** The owner can raise that to 10 without a review;
   beyond 10 needs Strava's. *"A Strava subscription is a prerequisite for creating an app."*
5. **A new revoke address has existed since 2026-06-01 and is the only one from 2027-06-01.** The
   API's own host changes too: the new one opens on **2027-01-04**, and no end is given for the old one.
6. **Since 2026-11-10 an upload can say who sees it**: `visibility`, as `followers_only` or `only_me`.

## Decision

### D-1 — What changes if we use the API

#### D-1.1 — What an owner accepts by making a developer app

Using the API *is* accepting: *"By accessing or using the Strava API Materials, you acknowledge that
you have read, and agree to abide by, this Agreement."* ⚠️ **So the maintainer's own test is the
moment of acceptance, not the release.** In plain words, the person or organisation accepts that:

- **Access is a favour, and can end at any time.** It is *"a privilege granted to you by Strava, not a
  right"*. Strava can change it, stop it or start charging for it (§2.1, §3.1, §3.2).
- **Strava decides whether we comply**: *"in its sole discretion"* (Policy §5).
- **New terms bind by carrying on.** A change takes effect when posted (§14.4.1; Policy §1). Somebody
  has to watch for one.
- **Strava may inspect.** It may audit the app, and we must help (§6.2).
- **We would pay for claims against Strava** that come from our app, our breach or our business
  (§12.1). What Strava can owe us is capped at the larger of a year's fees or $100 (§13.2).
- **We must tell Strava of a security breach within 24 hours** (§1.2; Policy §8.3).
- **Strava may use the app's name and marks** in its own marketing (§9.5), and we warrant that we hold the
  rights to allow it (§11.1 (h)). This code has many copyright holders, so what that promise covers here is
  a question for a lawyer.
- **Disputes go to San Francisco's courts**, or Ireland's for a party in the EEA (§14.1), and a claim
  must be brought within a year.
- **Some of it outlives the end**: §4, §5 and §9 to §14 (§4.3), the indemnity among them. When it ends we
  delete all Strava data, certify that, and tell our users (§4.4).

The party is whoever signs up: a person, or an organisation through somebody who can bind it. Q1 asks
which.

#### D-1.2 — The clauses that touch this product

| What we have | What the documents say | How it stands |
| --- | --- | --- |
| Segments and leaderboards, group rides, races, a virtual ride | *"You may not create applications that compete with or replicate Strava functionality"* (Agreement, highlights). No use of the API *"in any manner that is competitive to Strava or the Strava Platform"* (Policy §5.2). Neither names a feature: not leaderboards, not virtual riding | ⚠️ **Open, and the largest risk.** A reader at Strava could say yes to either. It is the first question to put to them |
| An optional AI write-up | *"You may not use the Strava API Materials or Strava Data, directly or indirectly"* in connection with developing or operating *"any AI Application"* (Policy §5.3). That term is not defined | ⚠️ **Open.** D-6 keeps the two apart, so that no Strava data reaches a model. A strict reading, that an app with an AI feature is itself such an application, is not answered by keeping them apart |
| Server software anybody can run | API tokens and credentials may not be shared or reused across *"multiple servers, services, applications, or end users"* (Policy §5.16 (c)); no app whose purpose is to give others access *"through your credentials or infrastructure"* | One helper for one registration (D-3). Anybody else who runs a helper makes their own app and accepts the terms themselves |
| A ride recorded here | Strava Data is *"all data you access or collect from the Strava API Materials"* (§2.3) | On those words, a ride we recorded is not Strava Data because we sent it. What Strava sends **back** is: the token answer, the rider's name, the upload's number and its messages |
| What we keep of that | No more than seven days (Policy §6.2), and all of it deleted within 30 days of a request or an unlink (§7.4), with a written confirmation (§2.5) | D-4 and D-5 keep almost nothing |

#### D-1.3 — What Strava can do about it, and the rule this project takes

By the text it can revoke the token, end the Agreement at once, block access for good, ask a court for
an order (§13.3) and claim on the indemnity. **So the worst case is not only that the link stops.**

**The rule: the link gives way, never the product.** If Strava objects to a leaderboard, a group ride or the
write-up, the link is switched off. No feature is removed, held back or designed round the API Agreement to
keep it. ADR 0009's sentence that no issue may cite Strava's terms as a reason not to build a feature
therefore stands. To make that cheap:

- the link is one directory in the client and one in the server, and nothing else depends on it;
- switching the helper off ends it for everybody, with no new release. Rides wait on the device, and
  the app says that linking is not available;
- *Send to Strava* (ADR 0125), which uses no API, stays, and is what a rider goes back to.

#### D-1.4 — It costs a subscription

A Strava subscription is needed to make the app, and Strava may require one of *"the developer or
specified end users"* (Policy §3.3). ADR 0036 D-7 says that no issue may take a paid service as a
prerequisite, and ADR 0057 D-3.4 says that any fee but a store's needs its own decision. This is it:
**one subscription, held by whoever registers the app, and nothing else.** No rider, no self-hoster,
no contributor and no test needs one. #5107 and #5108 are built and tested against a stand-in (D-8).
If Strava asked for one from riders, this carve-out would not cover it.

#### D-1.5 — What of ADR 0009 is superseded, and what stands

| ADR 0009 | |
| --- | --- |
| **D1**, *"We are not one of them, so it does not bind us"* | **Superseded.** Whoever registers the app is bound. The rest of D1, that the concepts are free to build, stands |
| **L1**, no logo and no mark | **Superseded for one image**, Strava's own *Connect with Strava* button on the link screen, if Q3 is answered yes. No name in a product, package, directory, file, domain or store listing field |
| **L4**, no HTTP client pointed at `strava.com` | **Superseded for the API's documented addresses.** No scraping, of anybody, stands |
| **R3** point 3, *"'Connect to Strava' [is] false here"* | **Superseded on the link's screens**, because there it becomes true. Nothing may still suggest that Strava endorses the app, and point 4, the non-affiliation sentence, stands |
| **R5**, files are *"the only channel"* | **Superseded** for a finished ride going out. Nothing comes **in** from Strava's API |
| *"There will never be a one-click Strava sync"* | No longer true once #5108 ships |
| **L2, L3, L5, R1, R2, R4** | **Stand** |

### D-2 — The flow

**One scope: `activity:write`.** Upload only is not offered. Nothing asks to read: not rides, not a
profile. If the rider unticks it, nothing is linked and the page says so.

1. The rider reads what will happen and presses the button. The app makes a random *verifier*, keeps
   it in memory for at most 10 minutes, and opens the helper's `start` address with the verifier's
   SHA-256 as `state`. The helper sends the browser to Strava's page with the client ID, the scope and
   that `state`.
2. The rider signs in and agrees **on Strava's own page, in their own browser**, never in a view this
   app controls. The app never sees a password.
3. Strava sends the browser to the helper's `return` address, with a one-time code. The helper
   encrypts the code together with the `state` and a time limit, and passes only that sealed text to
   the app.
4. The app checks that the `state` is one it is waiting for, and sends the sealed text and the
   verifier to the helper. The helper checks one against the other, exchanges the code with Strava,
   and answers with the tokens and the first name on the account.
5. The app asks *"Is this you?"* with that name, **once, and keeps it nowhere**. On *yes* it stores
   the tokens. On *no* it ends the link at Strava. On a shared tablet the browser may be signed in as
   somebody else, and every ride would go to them.
6. **Linked is not yet sending.** A switch, *Send each ride I finish*, is off until the rider turns it on.

**Why the code is sealed.** Strava documents no PKCE. Without it, a hostile app on the same phone that
claims the same return address gets the code, and hands it to our own helper, which would swap it for
tokens. Sealing gives the same protection with no help from Strava: what comes back is useless without
the verifier, which never left our app. The sealing key is random, made when the helper starts and held in
memory, so a restart costs a rider one more press.

| Somebody tries | What happens |
| --- | --- |
| Another app takes the return address | It gets sealed text it cannot use |
| A page or a message links **their** account to **your** app, to collect your rides | Refused: the app takes only a return it started, within 10 minutes, and asks *"Is this you?"* |
| Somebody gets you to approve a link that **they** started | The code comes back to your device, not theirs, and your app was not waiting for it |
| Somebody reads the code from the browser at that moment | ⚠️ They could use it first. The code works once and briefly, and only the browser and the helper see it. Accepted |

**Each platform:**

- **Android**: the browser opens as *Send to Strava* opens it. The app is called back by a scheme of
  its own, made from its identifier. The manifest gains one intent filter, the app's
  first beyond the launcher's, so `MainActivity` treats what arrives as untrusted.
- **iOS**: Apple's `ASWebAuthenticationSession`, as Strava's page says, which returns only to the app that
  opened it.
- **In a browser**: **not offered** (Q5). See D-4.

Opening Strava's own app instead of its web page, which it documents for both systems, is left out of
the first version: it is another path to test, and by the page the web address works without that app (M-1).

### D-3 — The token helper

**A second, separate program in `apps/instance`**, with its own entry point, in the same package and image.
It has no database, no session and no rider account, and it is not a route of the instance.

| Where it could run | |
| --- | --- |
| A route on `apps/instance` | Least work. But every rider's link would then lean on the server that holds rides, the secret would sit beside them, and the program that calls Strava would be the one that runs the AI write-up, which is the hardest thing to defend under Policy §5.3 |
| **A separate program from the same package (recommended)** | Reuses the listener, the rate limiter, the log that keeps only named fields and the secrets folder. It cannot reach a ride, because it has no store. One more container to run |
| A Worker on a free plan | Small and always up. But the secret would live with a third party and every token would pass through it, and its release path would be a second one |

**No paid service**: it runs on a machine the project already has (ADR 0036 D-7), beside the hosted
instance for released apps (Q2). For the test it runs on the maintainer's own machine. ⚠️ Behind a
tunnel, the tunnel's operator can read what passes, tokens among it (ADR 0047). That is acceptable for the
maintainer's own account and for nobody else's.

**Five addresses, and no others.** Names are #5107's to settle, and none carries Strava's name.

| | It takes | It does | It answers |
| --- | --- | --- | --- |
| `start` | `state` | — | a redirect to Strava's page |
| `return` | Strava's `code`, `state` and scope, or a refusal | seals the code | a redirect to the app, with a page and a button if that does not open |
| `finish` | the sealed code, the verifier | the exchange | both tokens, when they expire, the scope, a first name |
| `renew` | a refresh token | the refresh | both tokens and when they expire |
| `end` | a refresh token | the revoke | done, or not reached |

- **It stores nothing**: no database, no file, no cache. The secret comes from the secrets folder.
- **Everything else Strava's answer holds is dropped there**: the athlete's number, picture, town.
- **It never receives a ride**, and has no address that would take one.
- **It is not run unless somebody runs it**, and it refuses to start without a client ID and secret. An
  ordinary instance answers *not found* at these paths, as at any it does not have.

**Who can call it.** Anybody. The app is open source and has no account, so nothing it could send would
prove that it is the app. What limits a caller:

| | Limit |
| --- | --- |
| `start` and `return` | 20 an hour for each internet address |
| `finish` | 10 an hour for each address |
| `renew` | 30 an hour for each address |
| `end` | 10 an hour for each address |
| All calls to Strava together | 100 in 15 minutes, half of Strava's default for a new app |
| A request | 4 KB, known fields only, each checked for shape and length before Strava is called |
| Strava's answer | 10 seconds, 16 KB, no redirect followed, fixed addresses only |

These are the author's figures. A linked rider needs about one `renew` for each ride day. An address
is held in memory for at most an hour, to count, and is written nowhere.

**What it logs**: which of the five, the status and how long it took. **Never** a token, a code, a `state`,
a name, an internet address, a query string or Strava's own words. The query string matters most, because
`return` carries the code there. The proxy in front must write none either; the hosted one has no access
log.

**What a stolen token can do.** With a refresh token anybody can use the helper as the app does, until the
rider unlinks: put activities on that rider's Strava account, and edit those the app can see. It cannot read
their rides through a scope we never asked for. When a thief's refresh changes the token, the rider's own
copy stops working and the app says that the link has ended, which is the sign.

**What a stolen secret can do**: ask for approvals in our name, and use a stolen refresh token without the
helper. It opens nobody's account by itself. We would have to tell Strava within 24 hours. ⚠️ Whether the
secret can be changed without ending every link is not in the pages read.

**What a hostile caller can do**: use up the limits, so that linking and sending wait. No ride is lost.
Somebody could also point their own program at the helper and link its users in our name. Nothing here can
tell them apart: what answers it is the limits, and switching the helper off.

**ADR 0036 D-3's four invariants, one by one:**

| | |
| --- | --- |
| (a) Nothing that works with no instance starts to need one | **Holds.** Every feature of today works with the helper off, *Send to Strava* among them. The link is new, and needs no instance. `no-network.test.ts` gains two modules of its own, and the one for instance traffic stays one |
| (b) The device copy is never deleted on a confirmation | **Holds.** An upload changes a note beside the ride and never the ride. #5108 owes the test, reading the ride back on a fresh connection |
| (c) The instance is never the only place a rider's data is | **Holds.** The helper keeps nothing |
| (d) Nothing the client refuses to send leaves through the instance | **Holds.** No ride goes to the helper. What goes to Strava is the trimmed copy, never what a sync sends |

### D-4 — On the device

**One row in the app's own database**: the two tokens, when they expire, and whether sending is on. It
belongs to the athlete, as the zones and the signing key do.

| | |
| --- | --- |
| **Export** | Never in it. `not-in-the-copy.test.ts` is typed by the tables, so a new one does not compile until somebody says where it is |
| **Sync** | Never sent: not to an instance and not to another device |
| **Erase** | Removed with the athlete, whether or not there is a connection. The app first asks Strava to end the link, for a few seconds at most, and an erase never waits longer or fails for it |
| **Unlink** | Removed here at once, always, and ended at Strava through the helper. If Strava was not reached, the page says so and how to do it in Strava's settings |
| **Strava ends it** | On a refusal that says so, the tokens are deleted and the page says that the link has ended |
| **A new refresh token** | Written before the access token that came with it is used, and one refresh at a time. If the answer is lost on the way, the link may be lost with it, and the rider links again |

- **Android**: the app's private storage, which it already tells Android not to back up or transfer (#1451).
- **iOS**: the same storage. ⚠️ The privacy policy already says that an iCloud or computer backup may
  include it, so it may include the link. Q6 asks about the Keychain instead.
- **In a browser**: **the link is not offered**, for two reasons. A browser hands a page's answer over only
  if the other site allows that page, and nothing on Strava's pages promises it for an upload; the usual way
  round, sending the ride through a server, is what D-3 rules out. And a token in a web page is within reach
  of any script that gets onto it. *Send to Strava* works there.

### D-5 — The upload

1. **Off until the rider turns it on**, and it reaches only rides **finished after that, on this device**.
   No ride from before, no imported ride, and none that a sync brought. If two devices are linked, only the
   one that recorded a ride sends it.
2. **How it starts.** Saving a finished ride writes a *waiting* note beside it, in the same write. **A ride
   with no note is never sent by itself.** A discarded ride has none, and deleting a ride deletes its note.
3. **It goes from the device straight to Strava**, while the app is open and no ride is in progress.
4. **What is sent**: the FIT file that *Send to Strava* makes (`exportSharedActivity`), a random name for
   the file, whether it was on a trainer, and for a game ride the sport *virtual ride*, so that a ride
   indoors on a real road's line does not pass for one outdoors. **Not** the ride's name
   (today it is in the file's name and nowhere in the file), a note, a description or any write-up.
5. **Privacy zones are trimmed on every upload, with no exception and no switch.** It is the same
   function and the same edge as the shared copy. If everything is inside a zone, nothing is sent.
6. **Who sees it on Strava** is Q4.

**Never two uploads of one ride.** The note says where the ride is, and it is written **before** each step:

| Note | It means | What happens next | The rider is told |
| --- | --- | --- | --- |
| *waiting* | not sent: offline, the helper or Strava not reached, or a limit | tried when the app opens, when the connection returns, and after 1, 5 and 30 minutes, then hourly while open | that it goes when the device is online with the app open |
| *sending* | the request has started | if the answer is lost, or the app closes, it becomes *not known* | — |
| *accepted* | Strava took the file and is reading it | asked again, once a second at first, then slower. Strava's number for the upload is dropped when it is done, or after a day | that it was sent |
| *sent* | done | nothing, ever | that it was sent, and whether parts in a zone were left out |
| *already there* | Strava says it is a duplicate | nothing | that Strava has it, and nothing was added |
| *not known* | it may or may not have arrived | ⚠️ **never sent again by itself** | to look on Strava first, with *Send again* as their own press |
| *refused* | Strava could not use the file | not by itself | that Strava did not take it, that the ride is whole here, and the *Send to Strava* button |
| *not sent* | under a minute, or all inside a zone | nothing | which of the two |

- **Why *not known* stops.** Strava refuses a duplicate, but not by which rule, and asking what is there
  needs a scope we do not ask for. If M-6 below shows that the same bytes are refused every time, sending
  the same bytes again can be made automatic, and #5108 may do that.
- **Under a minute** is this project's own line: Strava's pages give no shortest ride. It keeps a
  press of *Start* made by mistake off somebody's feed.
- **Strava's own message is never shown or kept.** It may hold HTML and another activity's number. The app
  maps it to one of the rows above. By ADR 0004 D, no message here holds a place.
- **Nothing interrupts a ride.** The result is on the ride's page and on the card shown after saving.

### D-6 — Kept apart from the AI write-up

**Nothing that came from Strava, or that says a ride went there, reaches a model, and nothing a model
wrote goes to Strava.** The write-up works from the ride this device recorded, as it did before. Four tests
hold it:

1. **The client's modules.** An import walk, the one `runner-safety.test.ts` uses: nothing the write-up or
   the sync can reach includes the link's directory, and the link reaches neither of them nor the instance's
   transport. With a planted chain that must be found.
2. **The server's modules.** The same walk from the helper's entry point: no store, no analysis, no
   history, no sync. And from the instance's: no helper.
3. **What is sent.** A linked rider with a sent ride, whose token, upload number and notes hold known
   markers. The real write-up request, sync payload, history summary and export are built, and no marker is
   in any.
4. **The other way.** A ride with a write-up, a note and a name, each with a marker. The upload's bytes
   and fields hold none.

### D-7 — Every sentence that would become false

⚠️ None changes in this pull request. They change in #5108's, in the one commit that makes them untrue,
and the maintainer approves the words first (Q8). A sentence is false from the first release that
**can** link, not when somebody does.

| Where | The words today | Why they fail |
| --- | --- | --- |
| Privacy policy, *The short version* | *"on its own the app uploads nothing"* | It uploads a ride by itself for a rider who turned that on |
| the same | *"exactly **four** network calls"* | There would be two more. `policy.test.ts` holds the number |
| *What the app holds* | the table, and *"none of it leaves except by your own action"* | The tokens and the notes need rows. Turning it on is the rider's action; each ride after that is not |
| the same | *"Nothing here is linked to an identity unless you connect to an instance"* | A token stands for a Strava account |
| *Location* | *"A ride's positions leave the device only if you sync your rides with an instance"* | They go to Strava, trimmed |
| *What leaves the device* | *"Only these, and only when you do them"* | Two rows are missing, the helper and Strava, and the second half stops being true |
| *On an iPhone or iPad* | on the label: *"the rest only when you connect to an instance"*; on backups | A ride leaves with no instance; a backup may hold the link |
| *What the app does not do* | *"The only sharing is what your instance sends"*, *"Nothing is transmitted to us or to anybody else except"* | Both lists leave this out |
| *Deleting your data* | *"Some things an erase cannot reach"* | Rides already on Strava |
| Google Play, `data-safety.ts` | *Precise location*: `shared: false` | ⚠️ **The answer changes to shared.** Play has an exception for something the user starts, and this file has already declined to rely on it for a third party |
| the same | *Health info*, *Fitness info*: already shared | The answers stay; the reasons name only the hosted model. *Approximate location* gains the helper's and Strava's view of the internet address |
| the same, `DATA_PATHS` | the list of ways out | Two more, both encrypted |
| App Store, `app-privacy.ts` | *"what sync and rooms already send"* and the reasons beside it | The same facts. The types are declared already, so `PrivacyInfo.xcprivacy` should not change; #5108 checks |
| `privacy/boundaries.test.ts` | the departing payloads | The upload is one, asserted on the bytes sent. The helper's requests are another, with no coordinate |
| `privacy/no-network.test.ts` | `PERMITTED_NETWORK_CALLS`, and the case that lists its modules | Two modules, one `fetch` each. If the upload has to use the phone's own HTTP, the native list gains one file |
| ADR 0125 D-3 | *"The app makes no request to Strava, holds no key, and reads nothing back"* | False for a linked rider. ADR 0125 gets a dated pointer; its body is not edited |
| ADR 0125 D-1 | *Sync*, *connect*, *link* and *upload* *"stay out: each says that this app does something it does not"* | *Link* and *upload* become true. *Sync* does not: nothing comes back |
| `send-ride/send-ride.ts`, header | *"There is no Strava API here, no key and no account link"* | True of that directory, not of the app |
| Files, *Why this is a file and not a connection* | *"This project integrates with no other platform's API"* | False |
| `README.md`, *Relationship to other cycling apps* | *"It does not use their APIs, code, assets or data"* | False for Strava's API, and for one asset if Q3 is yes |
| Erase, `ERASE_CANNOT_REACH` and `ERASE_REMOVES` | both lists | Rides on Strava; the link itself |
| Instance screen | *"Your rides stay on this device."* | Too broad once rides go elsewhere by themselves |

**Checked, and still true:** the Ride screen's *"Nothing is sent unless you switched that on"*; *"No
tracking"*, *"never sell"* and *"no analytics"*; and *"nothing is sent to any instance until you choose
it"*, because the helper is not an instance. The Consumer Health Data page is about what the hosted instance
holds, and the helper gets no health data; #5108 reads it again.

**The policy must also gain** what the Agreement asks for: what is collected and how, how to withdraw and
how to ask for deletion (Policy §2.1), and that Strava collects usage data about the app (§6.5). §9.2 also
wants the app's terms to disclaim warranties for third parties. Only the hosted instance has terms today, so
that goes with Q1.

### D-8 — What a stand-in shows, and what needs the real Strava

**No test calls Strava, ever.** #5107 and #5108 are built against a small local server that answers as the
documentation says. It proves our half:

- the flow, a refusal, an unticked scope, a late or foreign return, a restart half-way;
- each limit, each refusal and each row of D-5's table, a lost answer and a closed app among them;
- the bytes sent, trimmed; the logs, read back; the erase, the unlink and the export, read back.

**A stand-in proves only that we match what we read.** These need the real one, on the maintainer's own
account, with **made-up rides** from the test corpus and never a real one:

| | To measure |
| --- | --- |
| M-1 | The whole flow on Android and iOS: does the browser come back to the app, signed in or not, with Strava's app installed or not |
| M-2 | Does `activity:write` work alone, for the upload **and** for asking after it |
| M-3 | Does the upload work from the app's web view, or does it need the phone's own HTTP |
| M-4 | Does Strava accept our FIT files, indoor and outdoor ([#138](https://github.com/openzigs/onyourleft/issues/138)), and is a game ride shown as virtual |
| M-5 | The largest ride. A developer reported in 2025 that files over 1 MB were refused; Strava's page gives no size |
| M-6 | What counts as a duplicate: the same bytes, the same ride trimmed otherwise, the same ride by hand |
| M-7 | Does the revoke also remove the app from the rider's Strava settings. The page says that only of the old address |
| M-8 | Do `renew` calls count against the app's limits, and what a limit looks like |

**The order**: this ADR accepted → the helper → the rider's side, both against the stand-in → the maintainer
makes the Strava app and runs M-1 to M-8 → **Strava's answer and #138's result** → anybody else. Until that
last step a released app does not show the link.

## Draft wording, for the maintainer to change or approve

Nothing below is decided.

**The link screen**

> **Strava**
>
> Link your Strava account once, and each ride you finish on this device can go to Strava by itself.
> Nothing is sent until you link and turn it on.
>
> **What goes to Strava.** The ride's file: its times, laps and distance, and what was recorded of
> power, heart rate, cadence, speed, height, temperature and position. The parts inside your privacy zones are always left out. Not the ride's name, your notes
> or an analysis. What Strava does with a ride is under Strava's own terms.
>
> **How it gets there.** Straight from this device to Strava. A small server of ours makes the link
> and renews it. The link's keys, the first name on your Strava account and your internet address pass
> through it, and it writes none of them down. It never gets a ride.
>
> **What we ask Strava for.** Permission to add rides. Strava's page says it also covers changing
> them, because Strava has no smaller one. We do not ask to read your rides there.
>
> **How to stop.** Press *Unlink* here at any time. That deletes the link from this device, asks Strava
> to end it, and tells you when it is done. Rides already on Strava stay until you delete them there. For
> anything else, write to privacy@openzigs.com.
>
> On Your Left is not affiliated with, endorsed by, or derived from Strava.

- *This Strava account belongs to \<first name\>. Is this you?* — *Yes, link it* · *No, do not link*
- *Send each ride I finish* (a switch)
- *Nothing was linked. Strava's page was closed, or permission to add rides was not given.*
- *Unlinked. The link is deleted from this device, and Strava has ended it.*
- *The link is deleted from this device. Strava could not be reached, so also remove On Your Left from
  the apps in your Strava settings.*
- *Strava has ended this link. Link again to go on sending rides.*
- *Linking is not available at the moment. Your rides are safe on this device.*

**On a ride**

- *Not on Strava yet. It goes when this device is online and the app is open.*
- *Sent to Strava.* — with, when it is so, *The parts inside your privacy zones are not in it.*
- *Strava already has this ride. Nothing was added.*
- *The connection dropped while this ride was being sent, so it may be on Strava already. Look there
  before you send it again.* — *Send again*
- *Strava did not take this ride. It is still here, whole.*
- *This ride is under a minute, so it was not sent to Strava.*
- *All of this ride is inside your privacy zones, so it was not sent to Strava.*

**The privacy policy**, a new section

> **Rides sent to Strava, if you link it.** This is off until you link your Strava account and turn on
> *Send each ride I finish*. Then, when you finish a ride on this device, the app sends its file to
> Strava: its times, laps and distance, and what was recorded of power, heart rate, cadence, speed, height,
> temperature and position, without the parts inside your privacy zones. It goes straight from your device to Strava, which also sees your internet address.
> From then on Strava holds that copy under its own terms and privacy policy, and you delete it there.
>
> To make the link and renew it, the app talks to a small server of ours. The keys Strava gives you,
> the first name on your Strava account and your internet address pass through it. It writes none of them
> down: it holds the address in memory for at most an hour, to limit how many requests one address can
> make. The app shows you the name once, to check that it is your account, and keeps it nowhere. It never receives a ride. Strava
> collects data about how this app uses its service.
>
> The keys are kept on this device. They are not in an export, are not synced, and are never used for
> an analysis. *Unlink* and *Erase this device* delete them, and the app asks Strava to end the link.

and in *The short version*: *"on its own the app uploads nothing"* gains *"**unless you link Strava and
turn on sending your rides there**"*.

## Consequences

- **A rider with no instance can link**, which the ruling of 2026-12-29 asks for and that of 2026-09-30 did
  not.
- **The project becomes a party to Strava's terms**, with what D-1.1 lists. This is the real cost, and it is
  taken when the maintainer makes the app, before a rider has used anything.
- **The project runs one more thing** that riders depend on. When it is down rides wait.
- **A third place holds rides**, on the rider's own choice, that an erase here cannot reach.
- **Somebody must watch** Strava's terms, the new API host from 2027-01-04 and the old revoke address's
  end on 2027-06-01. D-3 is built on the new revoke address from the start.
- **At most 10 riders** until Strava reviews the app.

### On acceptance

The change that sets this ADR's Status to Accepted also appends a dated pointer (ADR 0013) to ADR 0009,
ADR 0125 and ADR 0036, and gives `CLAUDE.md` §1's sentence on paid services its second exception. They are
not in this pull request, because until acceptance they would say something untrue.

## Questions for the maintainer

- **Q0 — Accept this ADR?** *Recommended: yes for the build and the maintainer's own test.* It lets
  nobody else link: that waits for Strava's answer.
- **Q1 — Who becomes the party to the Agreement: the maintainer in person, or the publisher's
  organisation?** *Recommended: the organisation*, because of the indemnity, **after reading both
  documents in full, and before the test**, which is when they are accepted. A lawyer's hour on D-1.1
  and D-1.2 is worth having before anybody else links.
- **Q2 — Where does the helper run for released apps?** *Recommended: as its own container on the hosted
  box*, whose proxy keeps no access log and which no tunnel reads. It is then a hosted deploy change, with
  that review.
- **Q3 — Use Strava's own *Connect with Strava* button?** The guidelines speak of apps that *"choose to
  use"* it, and the form for more than 10 riders asks for a picture of it. *Recommended: a plain
  button for the test, Strava's before the review.* It is their artwork, not open source, and the
  pages read do not say that it may be in a public repository; ask Strava with the rest.
- **Q4 — Who sees an uploaded ride on Strava?** *Recommended: leave it to the rider's own Strava
  settings*, as other apps do, and say so. The alternative is a choice of *Only me* or *Followers*.
- **Q5 — Leave the link out of the browser version?** *Recommended: yes* (D-4).
- **Q6 — On an iPhone or iPad, keep the link in the Keychain, out of backups?** *Recommended: not at first.*
  Whoever has that backup has the rides too, and the token adds little. It would be a native plugin of our
  own.
- **Q7 — Who may link, once Strava has answered?** The hosted instance is for invited adults in the United
  States, and this would reach every rider with the app, the EU and the UK included, whose
  internet address and keys would pass through our helper. *Recommended: decide this before the first other
  rider, with the lawyer of Q1.*
- **Q8 — The wording above**, and D-7's list. *Recommended: approve or change it on #5108's pull request,
  with the screens.*

**For Strava**, not for the maintainer: does an app with its own leaderboards, group rides and virtual
rides qualify; does an optional AI write-up that never sees Strava data make it an *AI Application*; may an
open-source app's public server be the one that holds the secret; and may the button's artwork be in a
public repository?

## What would make this wrong

- **Strava says no**, or says yes and later changes its terms. D-1.3 is what happens then.
- **Strava documents PKCE.** The helper would have nothing left to do, and should go.
- **M-2, M-3 or M-4 fails.** A second scope, or a ride passing through a server of ours, is a new
  decision and not a repair to this one.
- **The helper gains a sixth address, a database or a ride.** Then D-3's answers are no longer true.
- **Which of this a machine checks today: nothing.** The tests in D-3 to D-6 are owed by #5107 and #5108.
