# ADR 0127: A rider links Strava once, and each finished ride uploads by itself

- **Status**: **Accepted**, 2026-12-30, **for building the link and testing it against a stand-in for
  Strava, and for nothing beyond that**. Nobody has signed up with Strava, and nothing here signs up. What was
  decided, what was adopted for the build and what is still open is under *What was accepted*
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, who ruled on
  [#462](https://github.com/openzigs/onyourleft/issues/462) on 2026-12-29 that a rider links once and
  each finished ride then uploads by itself, with or without an instance, and on 2026-12-30 that
  building starts, to test on the maintainer's own account, with no other rider linked before Strava
  has answered. On 2026-12-30 the maintainer also accepted this plan with the scope above. That was given
  in conversation, so it is recorded here in the author's words. **The rest is the author's proposal, accepted
  for the build**
- **Issue**: [#5106](https://github.com/openzigs/onyourleft/issues/5106). The code is
  [#5107](https://github.com/openzigs/onyourleft/issues/5107) and
  [#5108](https://github.com/openzigs/onyourleft/issues/5108)
- **Number**: **0127**, the next free number in the three numbering records on 2026-12-30; no open
  pull request claimed it
- **Supersedes in part**, each from the moment *What was accepted* gives:
  - [ADR 0009](0009-clean-room-posture.md): **D1's premise**, for what is built on Strava's API;
    **L4**, for its API addresses alone; **L1**, for Strava's name as a plain word, and **R3** point 3, both for the
    link's own screens; and **R5**'s *"the only channel"* (D-1.5 lists each)
  - [ADR 0125](0125-a-button-may-name-the-service-a-ride-is-saved-for.md): **D-1**, which keeps the
    words *link* and *upload* out, for the link's own screens; and **D-3**'s *"makes no request to Strava,
    holds no key"*, for a rider who has linked
  - [ADR 0036](0036-a-self-hostable-instance-server-now.md) **D-7**, for one subscription the
    publisher holds, **not in force yet** (D-1.4)
- **Relates to**: [ADR 0004](0004-privacy-and-location.md) D and E (coordinates in messages; a copy for a
  third party is trimmed), [ADR 0046](0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md)
  (the AI write-up), [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) (what a
  tunnel can read; D-6 and D-8 on links that open the app), [ADR 0093](0093-the-side-camera-pairs-with-one-scan-remembers-the-pair-and-may-meet-through-the-instance.md)
  D-4 (the same, for pairing), [ADR 0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md) (the last
  carve-out from D-7), [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) (the hosted
  box, and D-2.3 on verified links), [ADR 0123](0123-a-copy-of-the-app-that-opens-in-a-browser.md) (the browser copy)

> **This is an engineering decision written by engineers. It is not legal advice, and it draws no
> legal conclusion.** It says what the documents say and what this project would do about it.

## What was accepted, and what is still open

**Accepted on 2026-12-30**: the link is built, #5107 and then #5108, and tested against a stand-in (D-8). Neither
issue needs a Strava account, a client ID or a secret to be finished.

⚠️ **One thing comes before #5107 starts**: the maintainer confirms that they have read the point about *documentation* in
D-1.1, and that the build goes ahead with it. It is about the build itself, and not only about signing up.

**Not accepted: signing up with Strava.** This ADR takes signing up as what accepts Strava's agreement (D-1.1 has the
one doubt about that), so it is a separate
decision of the maintainer's. It comes after they have read the API Agreement and the API Policy in full, and
preferably after Strava has answered the project's question about the two open clauses (D-1.2). Until that is
settled no real account is linked. After it, nobody but the maintainer links before the rest of D-8's order is done.

**Adopted for the build.** These are the recommendations below, taken so that the work can start. None
is a final answer. **Q4 and Q6 can change without a new ADR.** Q2, Q3 and Q5 can change only within what was accepted.
Moving the helper into the instance or to a third party, using Strava's artwork, or offering the link in the browser
version each needs a decision of the maintainer's, recorded in a new ADR:

| | For the build |
| --- | --- |
| Q2 | The helper is made to run as a container of its own on the hosted box. Nothing is deployed |
| Q3 | A plain button of our own. No artwork of Strava's |
| Q4 | Who sees a ride is left to the rider's own Strava setting |
| Q5 | No link in the browser version |
| Q6 | No Keychain on iPhone and iPad at first |

**Still open:**

| | What waits for it |
| --- | --- |
| Q1, who signs | Signing up, and so M-1 to M-9 |
| Q7, who may link later | The first rider who is not the maintainer |
| Q8, every sentence a rider reads | #5108's merge. It is settled there, with the screens. #5107 has no such sentence but the ones on its two pages, which stay drafts until then |
| The exception to ADR 0036 D-7 (D-1.4) | Paying for a subscription. It takes effect only when one is really needed, and nothing needs one now |

**The helper's host name is open too**, because Q2 does not choose it. The helper reads it from its own settings. The app takes it
as one build value, and a build without it declares no verified address and does not show the link. Tests use a
reserved name that cannot exist.

**When the superseded parts change.** For what is written in the source tree, now: a client for Strava's API may be
built (ADR 0009 L4), and the link's screens may use the words that say so (L1, R3 point 3, ADR 0125 D-1). For everything
else, when it happens: **ADR 0009's D1 stays as it is until somebody signs up**, and R5 and ADR 0125 D-3 stay true of every
app a rider can install until a release offers the link.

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

For the way back to the app (D-2), two more were read the same way on the same day: Android's
[verifying App Links](https://developer.android.com/training/app-links/verify-applinks) and Apple's
[`https` callback](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession/callback/https(host:path:)).
What Android 11 and older do when the check has not passed, and that a browser does not send what follows a `#`,
are the author's knowledge and were not looked up.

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
you have read, and agree to abide by, this Agreement including the Service Terms and the Policy."* ⚠️ **So signing up for the maintainer's own
test is the moment of acceptance, not the release.** Building against a stand-in
makes no request to Strava and uses no key of its. ⚠️ **One thing is not settled.** The Agreement's own definition of
*"Strava API Materials"* names *"documentation"* beside the interface, so a strict reader could say that using the developer
pages, as this ADR and a stand-in do, is already *"accessing or using"* them. **On that reading the terms would apply
already, to the build, and not only after a sign-up**, the two open clauses of D-1.2 among them. This ADR takes the sign-up as
the moment, does not claim that Strava would agree, and draws no conclusion about which reading is right. It changes nothing in what is
built: the stand-in needs no key and calls nobody. Whether to build with that open is the maintainer's to
confirm **before #5107 starts**.

In plain words, the person or organisation accepts that:

- **Three more documents come with it**: Strava's Terms of Service and its Privacy Policy, which the Agreement calls
  the *"Service Terms"*, and the API Policy. The brand guidelines are included by reference too.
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
prerequisite, and ADR 0057 D-3.4 says that any fee but a store's needs its own decision. The exception
is **one subscription, held by whoever registers the app, and nothing else.** ⚠️ **It is not in force.** It takes
effect only when the maintainer has decided to sign up and a subscription is really needed for that; until then
D-7 stands whole, and no issue may ask for one. No rider, no self-hoster,
no contributor and no test needs one. #5107 and #5108 are built and tested against a stand-in (D-8).
If Strava asked for one from riders, this carve-out would not cover it.

#### D-1.5 — What of ADR 0009 is superseded, and what stands

| ADR 0009 | |
| --- | --- |
| **D1**, *"We are not one of them, so it does not bind us"* | **Superseded from the day somebody registers the app**, who is then bound. Nobody has. The rest of D1, that the concepts are free to build, stands |
| **L1**, no logo and no mark | **Superseded for the plain word on the link's own screens**, as ADR 0125 did for its button. **No image for the build** (Q3): Strava's own *Connect with Strava* button would be the one exception, and needs a decision of its own. No name in a product, package, directory, file, domain or store listing field |
| **L4**, no HTTP client pointed at `strava.com` | **Superseded for the API's documented addresses.** They may be in the source; nothing calls them before the sign-up. No scraping, of anybody, stands |
| **R3** point 3, *"'Connect to Strava' [is] false here"* | **Superseded on the link's screens**, because there it becomes true. They ship to nobody before D-8's order allows it. Nothing may still suggest that Strava endorses the app, and point 4, the non-affiliation sentence, stands |
| **R5**, files are *"the only channel"* | **Superseded** for a finished ride going out, once a release offers the link. Nothing comes **in** from Strava's API |
| *"There will never be a one-click Strava sync"* | No longer true once #5108 ships |
| **L2, L3, L5, R1, R2, R4** | **Stand** |

### D-2 — The flow

**One scope: `activity:write`.** Upload only is not offered. Nothing asks to read: not rides, not a
profile. If the rider unticks it, nothing is linked and the page says so.

1. The rider reads what will happen and presses the button. The app makes a random *verifier*, keeps
   it in memory for at most 10 minutes, and opens the helper's `start` address with the verifier's
   SHA-256 as `state`. The helper sends the browser to Strava's page with the client ID, the scope,
   that `state`, and **`approval_prompt=force`**. Strava's own default, `auto`, sends a rider who has
   approved once straight back without asking. `force` always asks, so no link is made in silence.
2. The rider signs in and agrees **on Strava's own page, in their own browser**, never in a view this
   app controls. The app never sees a password.
3. Strava sends the browser to the helper's `return` address, with a one-time code. The helper
   encrypts the code together with the `state` and a time limit, and passes only that sealed text to
   the app, by an `https` address on the helper's own domain that only our app may open (*The way
   back to the app*, below).
4. The app checks that the `state` is one it is waiting for, and sends the sealed text and the
   verifier to the helper. The helper checks one against the other, exchanges the code with Strava,
   and answers with the tokens and the first name on the account.
5. The app asks *"Is this you?"* with that name, **once, and keeps it nowhere**. On *yes* it stores
   the tokens. On *no* it throws them away and stores nothing, **and does not end the link at Strava**,
   because that could end the account owner's own link on another device (D-4). On a
   shared tablet the browser may be signed in as somebody else, and every ride would go to them.
6. **Linked is not yet sending.** A switch, *Send each ride I finish*, is off until the rider turns it on.

**Why the code is sealed.** Strava documents no PKCE. Without it, a hostile app on the same phone that
claims the same return address gets the code, and hands it to our own helper, which would swap it for
tokens. Sealing gives the same protection with no help from Strava: what comes back is useless without
the verifier, which never left our app. The sealing key is random, made when the helper starts and held in
memory, so a restart costs a rider one more press.

**What sealing does not do.** It protects a link that **our** app started. A hostile app can start one of
its own, with its own verifier, because anybody may call the helper (D-3). If it could also receive the
answer, the verifier would match and it would hold the rider's tokens, and *"Is this you?"* would not help,
because our app would not be involved. Two things stand against that: the rider is always asked, and the
answer goes back only to our app.

| Somebody tries | What happens |
| --- | --- |
| Another app reads the answer to a link **our** app started | It gets sealed text it cannot use |
| Another app **starts** a link itself, to get your tokens | Strava's page always asks. If you agree, the answer opens **our** app, which was not waiting for it and refuses it. ⚠️ This holds only as far as the verified return does |
| Another app shows Strava's page in a view **it** controls | ⚠️ It can read the answer, and the password typed there too. Nothing we build can stop that. Accepted |
| A page or a message links **their** account to **your** app, to collect your rides | Refused: the app takes only a return it started, within 10 minutes, and asks *"Is this you?"* |
| Somebody gets you to approve a link that **they** started | The answer comes back to your device, not theirs, and your app was not waiting for it |
| Somebody reads the code from the browser at that moment | ⚠️ They could use it first. The code works once and briefly, and only the browser and the helper see it. Accepted |

#### The way back to the app

Something outside the app has to open it. **This project has refused a custom URL scheme each time it was
asked**, and a test holds that:

| Recorded | What it says | Here |
| --- | --- | --- |
| ADR 0047 D-6 and D-8 | No registered scheme for an instance's card, and none for a mailed token: any app on the phone may claim the same one. D-8 refuses an App Link too, because an unverified one opens in a browser and hands the token to whoever serves the page | **Followed** on the scheme. D-8's second reason is about a token anybody can use. Ours is sealed, travels after the `#`, which a browser does not send, and is useless without the verifier |
| ADR 0093 D-4 | No scheme for a pairing code, for the same reason. No App Link either: no domain for it | **Followed** on the scheme. The helper has a domain |
| ADR 0105 D-2.3 | An `https` link on the hosted instance's own origin, verified as an Android App Link and an iOS Universal Link. *"A custom URL scheme stays refused"* | **Followed**, for the helper's domain |
| `apps/web/src/instance/no-url-handler.test.ts` | Fails on any scheme, `VIEW` or `BROWSABLE` in the manifest and on any `appUrlOpen` listener, *"so a new scheme is a decision someone makes here"* | **This is that decision**, for one address. The change is listed below |

| Option | |
| --- | --- |
| A custom scheme, as Strava's own iOS sample has | Sealed text is not a recovery code or a card: another app that catches the answer to **our** link gains nothing. But a hostile app that starts its **own** link and registers our scheme gets the rider's tokens. **Refused**, as before |
| **A verified `https` address on the helper's domain (recommended)** | The phone opens our app for it only after finding, on that domain, that the app is ours. No other app can pass that check |
| A code the rider types | ADR 0047 D-8's answer for mail. Safe from another app, but sealed text is too long to type, and a short code would make the helper store something |

- **The address.** One fixed path, apart from the five in D-3, with the sealed text after the `#`. It must not
  match the helper's own `return`, or the unsealed code would open the app. Opened in a browser, it shows a
  fixed page that says to go back to the app and try again. **It fails closed**: with no proof, there is no link.
- **Android**: the browser opens as *Send to Strava* opens it. The manifest gains **one** intent filter, with
  `autoVerify`, `https`, that one host and that one path. It is the app's first beyond the launcher's, so
  `MainActivity` treats what arrives as untrusted. ⚠️ On Android 11 and older, where the check has not passed, the
  phone may offer a choice of apps, and a hostile one could be in it.
- **iOS**: Apple's `ASWebAuthenticationSession`, as Strava's page says, with its `https` callback, which asks for
  the domain to be associated with the app. A callback by scheme would return to whichever app opened the
  session, a hostile one included, so it is not used. The `https` one needs **iOS 17.4** and the app runs from 17.0:
  **on 17.0 to 17.3 the link is not offered**, and *Send to Strava* stays.
- **In a browser**: **not offered** (Q5). See D-4.

**What it costs.** The helper's host name is built into the app, so moving it needs a release. The domain
serves two fixed files, one for each system, naming the app and its signing certificates: Google Play's and the
direct download's. A test build is signed with another key, which goes in the test helper's file and never in the
released one's. For the maintainer's test the helper needs a name the internet can reach.

**What #5108 changes in `no-url-handler.test.ts`**, in the same pull request as the filter. It narrows and does
not go:

1. The manifest has exactly **one** `VIEW` filter (none in a build that names no host), with `autoVerify`; its only scheme is `https`, with one host
   and one exact path. A second filter, a custom scheme, `http`, a wildcard, or a path that matches `return`
   is red.
2. Exactly **one** named module listens for `appUrlOpen`; any other is red.
3. `Info.plist` declares no URL type, and the iOS entitlements name that one domain. The test reads neither today.
4. `oyl-instance` is refused everywhere, as now, and so is a handler in the web manifest or Capacitor's configuration.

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
instance for released apps (Q2). For the maintainer's own test, after a sign-up, it runs on their machine. ⚠️ Behind a
tunnel, the tunnel's operator can read what passes, tokens among it (ADR 0047). That is acceptable for the
maintainer's own account and for nobody else's.

**Five addresses, and no others.** Names are #5107's to settle, and none carries Strava's name. Beside them are
three fixed public files, the same for everybody, which take nothing in: the page at the app's own address and
the two that prove the app (D-2).

| | It takes | It does | It answers |
| --- | --- | --- | --- |
| `start` | `state` | — | a redirect to Strava's page, always with `approval_prompt=force` |
| `return` | Strava's `code`, `state` and scope, or a refusal | seals the code | a redirect to the app's `https` address, with a page and a button if that does not open |
| `finish` | the sealed code, the verifier | the exchange | both tokens, when they expire, the scope, a first name |
| `renew` | a refresh token | the refresh | both tokens and when they expire |
| `end` | a refresh token | the revoke | done, or not reached |

- **Every answer but the two proof files** sends `Referrer-Policy: no-referrer` and `Cache-Control: no-store`, the
  redirects and the errors too. The page at `return` and the page at the app's own address follow the rest of ADR 0105 D-2.3
  as well: they **load nothing from another origin** and run no script, and a `Content-Security-Policy` of
  `default-src 'none'` holds them to it, with an exception for a style of their own at most. The policy also sets
  `frame-ancestors`, `base-uri` and `form-action` to `'none'`, which `default-src` does not cover, so no other site can show
  either page in a frame. It matters most at `return`, where the
  address bar still holds Strava's unsealed code. #5107 owes a test that reads these headers off each answer.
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
| `renew` | 10 an hour for each address |
| `end` | 10 an hour for each address |
| `finish`, `renew` and `end` together | **20 a day for each address**, the same day as below |
| All calls to Strava together | **50 in 15 minutes and 500 a day**, the day starting at midnight UTC as Strava's does |
| A request | 4 KB, known fields only, each checked for shape and length before Strava is called |
| Strava's answer | 10 seconds, 16 KB, no redirect followed, fixed addresses only |

**Why 50 and 500.** Strava's defaults for one app are 200 requests in 15 minutes and 2,000 a day, and inside those 100 and
1,000 for everything that is not an upload ([rate limits](https://developers.strava.com/docs/rate-limits/), read 2026-12-30).
Its page does not say whether the exchange, the refresh and the revoke count (M-8). If they do, they come out of the
smaller pair, which the app's own question after each upload uses too. So the helper takes at most half of that pair.
**At the cap** the helper calls nobody and answers *try later*. The app treats that as *not reached*: the link is kept,
and rides stay *waiting*. The counts are in memory, so a restart starts them again.

**Why 20 a day for each address.** Without it, one address could use up the whole day's 500 by itself, since a made-up
token of the right shape still costs a call. A linked rider needs about one `renew` for each ride day, so 20 leaves room for
a household behind one address. An IPv6 address counts by its first 64 bits, as in the instance's own limiter. An address that reaches it gets *try later*, as at the cap, until midnight UTC.

These are the author's figures. An address is held in memory to count, until midnight UTC and so for at most a day, and is
written nowhere.

**What it logs**: which of the five, the status and how long it took. **Never** a token, a code, a `state`,
a name, an internet address, a query string or Strava's own words. The query string matters most, because
`return` carries the code there. The proxy in front must write none either; the hosted one has no access
log.

**What a stolen token can do.** With a refresh token anybody can use the helper as the app does, until the
rider unlinks: put activities on that rider's Strava account, and edit those the app can see. It cannot read
their rides through a scope we never asked for. When a thief's refresh changes the token, the rider's own
copy stops working and the app says that the link has ended, which is the sign. (A second device on the same
account may look the same: D-4, M-9.)

**What a stolen secret can do**: ask for approvals in our name, and use a stolen refresh token without the
helper. It opens nobody's account by itself. We would have to tell Strava within 24 hours. ⚠️ Whether the
secret can be changed without ending every link is not in the pages read.

**What a hostile caller can do**: use up the limits, so that linking and renewing wait. One internet address
can use 20 of the day's 500 calls. It takes 25 addresses to use all of them, until midnight UTC, and somebody who has those can do it
every day. No ride is lost, a device whose access token is still good goes on sending,
and Strava's own daily limit is not used up by it.
Somebody could also point their own program at the helper and link its users in our name. Nothing here can
tell them apart. What stands in the way is that Strava always asks and that the answer opens only our app
(D-2). What is left is a program that shows Strava's page itself, or a person who copies the address out of a
browser for it. What answers those is the limits, and switching the helper off.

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
| **Unlink** | Removed here at once, always, and ended at Strava through the helper. If Strava was not reached, the page says so and how to do it in Strava's settings. Every *waiting* note is cleared with it (D-5) |
| **Strava ends it** | On a refusal that says so, the tokens are deleted, every *waiting* note is cleared, and the page says that the link has ended |
| **A new refresh token** | Written before the access token that came with it is used, and one refresh at a time. If the answer is lost on the way, the link may be lost with it, and the rider links again |

**Two devices, one Strava account.** Each device links for itself and holds its own tokens, which are never
passed between them. ⚠️ **Whether Strava keeps a separate approval for each, or one for the account, is not in the
pages read**: they speak of *"the refresh token for this user"*, and do not say what a second approval does to
the first. M-9 measures it. Until then the app assumes the worse case, that they share one:

- ***No* at *"Is this you?"* never ends anything at Strava.** The tokens are thrown away here, and the page says
  how the account's owner can remove the app if they do not use it. If the approval is shared, making it may
  already have ended their link elsewhere, which M-9 also looks at.
- ***Unlink* and *Erase* do end it at Strava**, because that is what the rider asked for, and both say first that
  the same account's link on another device may end too.
- **A device whose link was ended by another says that it has ended**, clears what was waiting and does not try
  again by itself, so two devices cannot take the link from each other in turn.
- **If M-9 shows one shared approval**, only one device at a time can stay linked, and the link screen says so
  before the button. #5108 does not reach other riders with that unanswered.

**Where that row is kept:**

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
| *not sent* | under a minute, all inside a zone, or sending stopped before it went | nothing | which of the three, with the *Send to Strava* button for the last |

- **Turning the switch off, *Unlink*, and a link that ends each clear every *waiting* note**, to *not sent*, in the
  same write that turns the switch off or deletes the tokens. Turning it on again, or linking again, sends **none**
  of those rides: the rider may have changed their mind, or linked another account. The step from *waiting* to
  *sending* is one write that also finds the switch on, so a press of *off* cannot lose to a try that is about to
  start. A request already on its way cannot be called back: it, and an *accepted* one that can no longer be asked
  about, becomes *not known*. *Send again* shows only while linked. Being offline, a limit, and the helper being
  switched off end nothing: those rides stay *waiting*.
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
| the same | *"Otherwise they are never transmitted — not to us and not to anybody else"* | The same: they are, to Strava, and not by a sync |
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
| `instance/no-url-handler.test.ts` | no `VIEW`, `BROWSABLE` or scheme in the manifest, no `appUrlOpen` | One verified address and one listener, as D-2 lists |
| About page, *Where your data lives*, `AboutView.tsx` | *"nothing is uploaded unless you sync with a server you chose to connect to. Rides leave this device only when you export them yourself, or sync them with that server"* | ⚠️ False twice for a linked rider. **`AboutView.test.tsx` pins these words, so leaving them would stay green**: #5108 changes the test with them |
| the same, on iPhone and iPad, `ABOUT_DATA_WITHOUT_INSTANCE` | *"nothing is uploaded: rides are recorded, stored and read back locally, and they leave this device only when you export them yourself"* | The same, and pinned the same way. The browser copy shows this too, where it stays true if Q5 is yes, so the two need different words |
| About page, *Privacy* | *"Nothing is sent to us unless you connect to this project's instance"*, and rides, heart rate or position go *"nowhere unless you connect to an instance"* | The helper is ours and is sent the link's keys; a ride goes to Strava |
| the same, `ABOUT_PRIVACY_WITHOUT_INSTANCE` | *"Nothing is sent to us"*, and *"the app sends your rides, your heart rate or your position nowhere"* | The same |
| App Store description, `apps/mobile/APP_STORE.md` | *"Your rides are kept on this device, and they leave it only when you export them yourself."* | False from the release that can link. It is typed into App Store Connect by hand, so it changes there with that release |
| Google Play's full description | Only one paragraph of it is in this repository (`RELEASE.md`, *What the owner enters in Play Console*), and that one stays true | ⚠️ **Not checked.** #5108 reads the rest in Play Console against this table |
| App Store review notes, the same file | *"the app has no sign-up or sign-in anywhere"* | The rider signs in on Strava's page, which the app opens. *"Nothing in the app needs a sign-in"* and *"it creates no account"* stay true. A reviewer needs to be told how to see the link |
| `README.md`, *Privacy* | *"the app sends no ride, heart rate or position anywhere except to an instance you choose to sign in to"* | Strava is a second place |
| Files, *Why this is a file and not a connection* | *"This project integrates with no other platform's API"* | False |
| `README.md`, *Relationship to other cycling apps* | *"It does not use their APIs, code, assets or data"* | False for Strava's API, and for one asset if Q3 is yes |
| Erase, `ERASE_CANNOT_REACH` and `ERASE_REMOVES` | both lists | Rides on Strava; the link itself |
| Instance screen | *"Your rides stay on this device."* | Too broad once rides go elsewhere by themselves |

**Checked, and still true:** the Ride screen's *"Nothing is sent unless you switched that on"*; *"No
tracking"*, *"never sell"* and *"no analytics"*; *"There is no account to make and no subscription"* in the App Store
description and *"There is no account unless you connect the app to an instance"* in the policy, because linking
makes no account with us; and *"nothing is sent to any instance until you choose
it"*, because the helper is not an instance. The Consumer Health Data page is about what the hosted instance
holds, and the helper gets no health data; #5108 reads it again.

**The policy must also gain** what the Agreement asks for: what is collected and how, how to withdraw and
how to ask for deletion (Policy §2.1), and that Strava collects usage data about the app (§6.5). §9.2 also
wants the app's terms to disclaim warranties for third parties. Only the hosted instance has terms today, so
that goes with Q1.

### D-8 — What a stand-in shows, and what needs the real Strava

**No test calls Strava, ever.** #5107 and #5108 are built against a small local server that answers as the
documentation says. It needs no account: the client ID and secret in a test are made up. **The stand-in's address is
handed over in test code.** No setting and no environment variable can replace Strava's addresses with another host, in the helper or in the
app, because that would be a way to send the secret or a ride there. The app's one build value names the helper only, and
is fixed when the app is built. It proves our half:

- the flow, a refusal, an unticked scope, a late or foreign return, a restart half-way, `force` on every `start`;
- each limit, both of the day's among them, the headers on each answer, each refusal and each row of D-5's table, a lost answer and a closed app among them;
- the bytes sent, trimmed; the logs, read back; the erase, the unlink and the export, read back.

**A stand-in proves only that we match what we read.** These need the real one, on the maintainer's own
account, with **made-up rides** from the test corpus and never a real one:

| | To measure |
| --- | --- |
| M-1 | The whole flow on Android and iOS: does the browser come back to the app, signed in or not, with Strava's app installed or not; the verified address on each, and the page at it when the check has not passed |
| M-2 | Does `activity:write` work alone, for the upload **and** for asking after it |
| M-3 | Does the upload work from the app's web view, or does it need the phone's own HTTP |
| M-4 | Does Strava accept our FIT files, indoor and outdoor ([#138](https://github.com/openzigs/onyourleft/issues/138)), and is a game ride shown as virtual |
| M-5 | The largest ride. A developer reported in 2025 that files over 1 MB were refused; Strava's page gives no size |
| M-6 | What counts as a duplicate: the same bytes, the same ride trimmed otherwise, the same ride by hand |
| M-7 | Does the revoke also remove the app from the rider's Strava settings. The page says that only of the old address |
| M-8 | Do `renew` calls count against the app's limits, and what a limit looks like |
| M-9 | Whether two links to one account share an approval: link two devices, then renew, unlink and press *No* on one, and look at the other each time (D-4) |

**The order**: this ADR accepted (done) → the helper → the rider's side, both against the stand-in → **the maintainer
decides whether to sign up** (Q1), after reading both documents in full and preferably after Strava has answered → they
make the Strava app and run M-1 to M-9 → **Strava's answer, #138's result and Q7** → anybody else. Until that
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
- On *No*: *Nothing was linked. If you do not use On Your Left with that Strava account, you can remove it from the
  apps in that account's Strava settings.*
- Before *Unlink* and *Erase*: *If you linked the same Strava account on another device, its link may end too.*
- *Rides that were waiting to go to Strava will not be sent. You can still send each one yourself, from its page.*
  (after the switch is turned off, after *Unlink*, and when the link has ended, if any were waiting)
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
> down: it holds the address in memory for at most a day, to limit how many requests one address can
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
- **Whoever signs up becomes a party to Strava's terms**, with what D-1.1 lists. This is the real cost. It is not
  taken by accepting this ADR, as this ADR reads the Agreement. It is taken when the Strava app is made, before a rider
  has used anything. D-1.1 has the doubt about that.
- **The build may be for nothing.** If the maintainer decides not to sign up, or Strava says no, the code is taken out
  or stays switched off, and *Send to Strava* is what riders have.
- **The project runs one more thing** that riders depend on. When it is down rides wait.
- **A third place holds rides**, on the rider's own choice, that an erase here cannot reach.
- **Somebody must watch** Strava's terms, the new API host from 2027-01-04 and the old revoke address's
  end on 2027-06-01. D-3 is built on the new revoke address from the start.
- **At most 10 riders** until Strava reviews the app.

### On acceptance

The change that set this ADR's Status to Accepted also appended a dated pointer (ADR 0013) to ADR 0009,
ADR 0125 and ADR 0036. **`CLAUDE.md` §1 is not changed.** Its sentence, that no issue may take a paid service as a
prerequisite, is true as it stands, because the exception of D-1.4 is not in force. The change that brings the exception
into force adds it there.

## Questions for the maintainer

Q0 is answered. Q2 to Q6 are adopted for the build; *What was accepted, and what is still open* says how far each can change. **Q1, Q7 and Q8 are open.**

- **Q0 — Accept this ADR?** **Answered 2026-12-30: yes, for the build against a stand-in.**
  Signing up with Strava was left out of that yes, and so was everything that follows from it.
- **Q1 (open) — Who becomes the party to the Agreement: the maintainer in person, or the publisher's
  organisation?** *Recommended: the organisation*, because of the indemnity, **after reading both
  documents in full, and before signing up**, which is when this ADR takes them as accepted (D-1.1 has the doubt). A lawyer's hour on D-1.1
  and D-1.2 is worth having before anybody else links.
- **Q2 (for the build: as recommended) — Where does the helper run for released apps?** *Recommended: as its own container on the hosted
  box*, whose proxy keeps no access log and which no tunnel reads, under a host name of its own, which is built into
  the app (D-2). It is then a hosted deploy change, with
  that review.
- **Q3 (for the build: as recommended) — Use Strava's own *Connect with Strava* button?** The guidelines speak of apps that *"choose to
  use"* it, and the form for more than 10 riders asks for a picture of it. *Recommended: a plain
  button for now, Strava's before the review.* It is their artwork, not open source, and the
  pages read do not say that it may be in a public repository; ask Strava with the rest.
- **Q4 (for the build: as recommended) — Who sees an uploaded ride on Strava?** *Recommended: leave it to the rider's own Strava
  settings*, as other apps do, and say so. The alternative is a choice of *Only me* or *Followers*.
- **Q5 (for the build: as recommended) — Leave the link out of the browser version?** *Recommended: yes* (D-4).
- **Q6 (for the build: as recommended) — On an iPhone or iPad, keep the link in the Keychain, out of backups?** *Recommended: not at first.*
  Whoever has that backup has the rides too, and the token adds little. It would be a native plugin of our
  own.
- **Q7 (open) — Who may link, once Strava has answered?** The hosted instance is for invited adults in the United
  States, and this would reach every rider with the app, the EU and the UK included, whose
  internet address and keys would pass through our helper. *Recommended: decide this before the first other
  rider, with the lawyer of Q1.*
- **Q8 (open) — The wording above**, and D-7's list. *Recommended: approve or change it on #5108's pull request,
  with the screens.* To settle with it: whether D-7's sentences change when #5108 merges, or in the later change that
  first shows the link. Until that one, today's sentences stay true of every released app.

**For Strava**, not for the maintainer: does an app with its own leaderboards, group rides and virtual
rides qualify; does an optional AI write-up that never sees Strava data make it an *AI Application*; may an
open-source app's public server be the one that holds the secret; and may the button's artwork be in a
public repository?

## What would make this wrong

- **Strava says no**, or says yes and later changes its terms. D-1.3 is what happens then.
- **Strava documents PKCE.** The helper would have nothing left to do, and should go.
- **The verified return does not work in M-1**, on a system or a browser riders use. The way back is then a new
  decision. It does not fall back to a custom scheme.
- **M-2, M-3 or M-4 fails.** A second scope, or a ride passing through a server of ours, is a new
  decision and not a repair to this one.
- **The helper gains a sixth address that takes something in, a database or a ride.** Then D-3's answers are no longer true.
- **Which of this a machine checks today: nothing.** The tests in D-3 to D-6 are owed by #5107 and #5108.
