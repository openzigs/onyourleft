# Releasing the Android app

[#95](https://github.com/openzigs/onyourleft/issues/95). Read [§1](#1-what-has-and-has-not-been-done) before trusting anything else here.

§1 to §11 are Android. **§12 to §15 are iOS** (export compliance, #1777; the App Privacy label,
#1776; building, signing and uploading to TestFlight in CI, #1778 and #1779; the App Store
submission, #1780) and stand on their own: nothing in §1 to §11 applies to them, and they change nothing in them.

## 1. What has and has **not** been done

⚠️ **This table used to open "nothing in this document has been executed", and a
reader who remembers that sentence is reading the old file.** The pipeline has
been run, and 0.9.0, 0.10.0 and 0.11.0 have each been published on GitHub with it
(§8). 0.10.1 was made on a branch and has not been sent out; `main` says 0.11.1,
which has no tag yet (§8). The table says what is still outstanding.

| Piece | State |
| --- | --- |
| `REL001` — no committed key material | **Enforced and tested.** `scripts/check-repo-rules.sh`, six fixtures, runs on every pull request |
| `REL002` — target API floor | **Enforced and tested.** Eleven fixtures. ⚠️ Since #95 it reads **every** Gradle file under `android/`, not `variables.gradle` alone — §7 says what it used to miss |
| `.github/workflows/release.yml` | **Run, and green.** Two `workflow_dispatch` runs on 2026-09-16 assembled a **signed release APK** on a GitHub-hosted runner — [35160018484](https://github.com/openzigs/onyourleft/actions/runs/35160018484) and, with the verification step below, [35162828363](https://github.com/openzigs/onyourleft/actions/runs/35162828363) — and a third on 2026-09-17, after §10's alias migration, did the same on `main`: [35213089600](https://github.com/openzigs/onyourleft/actions/runs/35213089600). **Run on a tag three times**, `v0.9.0` on 2026-11-26: [45838994420](https://github.com/openzigs/onyourleft/actions/runs/45838994420), `v0.10.0` on 2026-12-29: [52534572589](https://github.com/openzigs/onyourleft/actions/runs/52534572589), and `v0.11.0` on 2027-01-01: [53192494649](https://github.com/openzigs/onyourleft/actions/runs/53192494649). Each published its GitHub Release (§8) |
| The signing key | **In CI secrets, and used.** Nothing about the key is in this repository, which is `REL001`'s whole job |
| The key alias | **A repository VARIABLE, set, and the secret deleted** — both on 2026-09-17. `release.yml` stopped reading `secrets.ANDROID_KEY_ALIAS` in [#338](https://github.com/openzigs/onyourleft/issues/338) — a secret's value is redacted from every log line that contains it and that one was the word `upload`. A `workflow_dispatch` run on `main` after the change, [35213089600](https://github.com/openzigs/onyourleft/actions/runs/35213089600), signed and verified with the same certificate as before. ⚠️ **This row used to say the variable was "not set yet" and that "the next release run fails"; a reader who remembers that is reading the old file** (corrected 2026-09-30, #955). §9 is why, §10 is the procedure and its results |
| The App Bundle (`.aab`) Play needs | **Built, signed with the upload key, verified, and kept as the `android-aab` workflow artefact** ([#958](https://github.com/openzigs/onyourleft/issues/958)). Never uploaded to Play from CI, and never a GitHub Release asset. §11 |
| The Play account decision | **Taken, 2026-09-30**: an **organization** account under Zylos Labs LLC, D-U-N-S verified, so the 12-tester closed test does not apply. §3. The app is on Google Play since 0.9.0 (§8); §11 lists what was entered and what is not recorded |
| A published privacy policy | **Written and linked.** [`docs/privacy-policy.md`](../../docs/privacy-policy.md), reachable from the app's About page. §4 |
| The Health apps declaration | **Filed, 2026-11-25**, and nothing of it is waiting: read in Play Console on 2026-12-31 ([#3754](https://github.com/openzigs/onyourleft/issues/3754#issuecomment-8267153813)). Google [requires it](https://support.google.com/googleplay/android-developer/answer/14738291) of every app published on Play. The public listing does not show it. §11 |
| The Data Safety form | **Filed, for 0.9.0 and again for 0.10.0**, and nothing of it is waiting: read in Play Console on 2026-12-31 ([#3754](https://github.com/openzigs/onyourleft/issues/3754#issuecomment-8267153813)). [Play's page for the app](https://play.google.com/store/apps/datasafety?id=dev.openzigs.onyourleft), read 2026-12-24, shows the answers `src/android/data-safety.ts` held at the tag `v0.9.0`; read again 2026-12-29, it also shows **Email address**, which 0.10.0 added. §11 lists what the page cannot show. That the app does not read the **device's** own location is asserted against the merged manifest. §4 |
| A signed build installed on a device | **Done**, 2026-11-25: the APK of a dispatch run, installed and launched on a phone (recorded on #95) |

docs/agents/commands.md §4a's rule — that a documented command nobody has run is the most
expensive kind of wrong — is why that table is first rather than last.

## 2. Why the key scan is a repository rule rather than a CI step

`REL001` is the one rule in `check-repo-rules.sh` whose violation **cannot be
undone by fixing it**. A pushed commit is permanent regardless of what a later
commit deletes, and an Android upload key is not rotatable: Play identifies the
app by the key, so a leaked one is a leaked app identity, not a leaked secret.

GitHub's secret scanning with push protection is on for this repository and would
catch some of these. It runs server-side, when a push is attempted. `REL001` runs
on a bare clone with no toolchain, before that — and it has a content half as
well as a name half, because a private key pasted into a file called `config.yml`
has no telling name at all.

## 3. The Play account — an owner decision, with a deadline attached

Google Play, verbatim from `support.google.com/googleplay/android-developer/answer/14151465`:

> _"If you have a newly created personal developer account, you must run a closed
> test for your app with a minimum of 12 testers who have been opted-in for at
> least the last 14 days continuously."_

Testers who opt in, test for under 14 days and opt out **do not count**, and the
14 days must be consecutive. For a pre-release open-source project, finding 12
people to hold an install for two unbroken weeks is a scheduling hazard rather
than a formality.

**Organization accounts, D-U-N-S verified, are exempt.** The project is already
under the `openzigs` GitHub organization, so registering the Play account as an
organization sidesteps it — but D-U-N-S verification itself takes time, which is
why #95 was filed now rather than at release.

Re-checked **2026-09-16**, and nothing has moved: the rule still applies to
personal accounts created on or after 2023-11-13, the tester minimum is still 12
(reduced from 20 in December 2024), and an organization account verified against
a legal entity is still exempt.

⚠️ **This decision has not been taken and cannot be taken from here.** #95's
third criterion is that either the org account is registered _or_ this file
records the fallback **with named testers**. Neither has happened, and no code
change can make either happen — it needs somebody with a card and a company
number. Whoever takes it writes the outcome and the date below this line.

<!-- The Play account decision goes here: what was registered, by whom, on what
     date. If it is a personal account, the twelve testers go here by name with
     the date each opted in, because the 14 days are consecutive and a list
     nobody wrote down is a list that restarts. -->

**Taken on 2026-09-30, by the owner** (recorded from
[#958](https://github.com/openzigs/onyourleft/issues/958)): a Google Play
developer account registered as an **organization**, Zylos Labs LLC, verified
with a D-U-N-S number. The closed-test rule above is for new **personal**
accounts, so it does not apply and no tester list is needed. ⚠️ The paragraph
above saying the decision "has not been taken" is the old state, kept because
this section's history is the reason the account is an organization one.

## 4. Health policy, the privacy policy, and the Data Safety form

Play's Health Content and Services policy covers apps that are _not primarily_
health apps:

> _"If your app is not primarily a health app, but has health-related features
> and accesses health data, it is still in scope of the Health App policy… (for
> example… games apps that collect a user's activity data as a way to advance
> game play)."_

That example is this app: heart rate and power are health data and they advance
gameplay.

**The privacy policy exists**, at [`docs/privacy-policy.md`](../../docs/privacy-policy.md).
⚠️ Play requires an app in scope of the health policy to carry the policy link
**inside the app** as well as in the store listing, and requires the two to be
the same URL. `apps/web/src/privacy/policy.ts` is the single place that URL is
written down; the About page renders it and `AboutView.test.tsx` fails if it
stops matching. The URL to paste into Play Console is `PRIVACY_POLICY_URL` from
that file, not one typed out by hand.

**The Data Safety answers are `src/android/data-safety.ts`**, written down as
data rather than left in a screenshot of a console — a form nobody can read from
the repository is a form nobody can review. Most rows are "not collected", which
is a statement about the product: there is no server (owner decision D6) and no
analytics. ⚠️ **"No outbound request in the client at all" stopped being true
with [#534](https://github.com/openzigs/onyourleft/issues/534)**: a ride's map
requests tiles from `tiles.openzigs.com` by default (a rider can turn that off in
Settings). ⚠️ **Since [#558](https://github.com/openzigs/onyourleft/issues/558)
the approximate-location row is "collected"**, and a reviewer who remembers it
resting on Play's ephemeral-processing exemption is reading the old file:
Cloudflare's standard HTTP analytics keep each tile request's IP address, time
and user agent where this project's account can see them for up to 7 days, which
is not ephemeral. They do **not** keep which tile: the basemap is one PMTiles
file, the tile is picked by a `Range` header the dataset has no field for, and
every request for it has the same path. The terrain archive is read the same
way. A file of the routing graph does name its square, about 28 by 22 km, and
that is still approximate. §8 has a step that re-checks both before every tag.

**The form's two section-level answers are filed too**, and are in the same file
as `DATA_SAFETY_SECTION_ANSWERS`
([#562](https://github.com/openzigs/onyourleft/issues/562)); the owner decided
both on 2026-09-30 and enters them in Play Console:

- **Is all of the user data collected by your app encrypted in transit? Yes**,
  with one exception the form cannot carry: a picture or a ride's numbers sent
  to a computer on the rider's own network can travel over plain `http://`. The
  privacy policy discloses it, and `sectionAnswerFaults` fails if any other path
  can be plain `http:` without being named as an exception (`DATA_PATHS`, each
  held to the address rule in `apps/web` that decides it).
- **Do you provide a way for users to request that their data is deleted? Yes**:
  in the app, with *Delete my account on this instance* on the Instance screen
  ([#906](https://github.com/openzigs/onyourleft/issues/906)), or by email to
  `DELETION_REQUEST_EMAIL` (privacy@openzigs.com), named in the privacy policy.
  ⚠️ **This used to say "by email, until in-app deletion ships"; a reader who
  remembers that is reading the old file** (#906, 2026-10-27).

**Play's account-deletion requirement is met by #906**, separately from that
answer: an app that lets a rider create an account — this one does, on an
instance, at *Connect* — must offer both an in-app path and a web link.

- **In the app:** *Delete my account on this instance*, on the Instance screen
  while signed in (`apps/web/src/views/EraseAccount.tsx`). It calls
  `DELETE /v1/account` with the step-up the instance requires, a statement
  signed just then by the device's key, and deletes nothing on the device.
- **The web link:** `ACCOUNT_DELETION_URL` from
  `apps/web/src/privacy/policy.ts`, derived from the path of
  [`docs/delete-your-account.md`](../../docs/delete-your-account.md) as the
  policy's URL is, so `policy.test.ts` fails if the page moves. It names the
  app, the in-app path, the email route, and what is deleted and kept, and
  needs no paid service: it is a page of this public repository.

#95's fifth criterion asks a reviewer to confirm the **merged** manifest supports
the "no location collection" claim — since #558, the claim that the app does
not read the **device's** location (the precise-location row). That is now done
twice over:

- [#318](https://github.com/openzigs/onyourleft/issues/318) established what the
  merged manifest carries and reviewed each entry, and
- `data-safety.test.ts` runs `locationClaimFaults` over that merged manifest, so
  an injected or unbounded location permission is a red test rather than a
  review nobody repeats. The bound is the whole safety: `ACCESS_FINE_LOCATION`
  at `maxSdkVersion="30"` grants nothing on Android 12 or later, and the same
  permission unbounded is a runtime grant everywhere.

⚠️ **Two limits on that, stated rather than implied.** The assertions skip
loudly where no Gradle build has been run, which includes CI — docs/agents/ci.md §4c —
so they are a local gate rather than a pull-request one. And only the **debug**
variant's merge has ever been produced; `merged-manifest.ts` looks for the
release variant too and has never found one.

### The wording checklist for the listing, the README and release notes

[ADR 0048](../../docs/adr/0048-workouts-that-change-during-the-ride.md) D-12 (the
owner's Q12 on #1233) bans a list of words from everything this project says
about a workout, because a regulator reads intended purpose from what a product
says about itself. `apps/web/src/privacy/no-medical-wording.test.ts` scans the
client's source for them ([#1245](https://github.com/openzigs/onyourleft/issues/1245)).
**No scan reaches the Play listing, the README or release notes**
([spike 0008](../../docs/spikes/0008-eu-uk-medical-device-read.md) §8), so a
person reads those, before every release and whenever one of them changes:

- [ ] None of them says _cardiac_, _heart condition_, _rehabilitation_,
      _patient_, _therapy_, _safe heart rate_, _protects your heart_, _medical_
      or _clinical_, in any form. The list is `BANNED_WORDS` in
      `apps/web/src/privacy/no-medical-wording.ts`; read it from there.
- [ ] No heart-rate number is called a limit for health or safety. It is _the
      range you chose_.
- [ ] Nothing claims to prevent, treat or reduce the risk of anything, and
      nothing says the app does not (ADR 0030 R5, its negative form included).
- [ ] The purpose given is training: _to help you ride at the effort you
      chose_.
- [ ] The features are called _heart-rate hold_ and _re-plan during the ride_,
      and none of the names ADR 0048 D-13 lists is used.
- [ ] Screenshots in the listing show no sentence that breaks the rules above.

## 5. Android developer verification — re-checked 2026-09-16

⚠️ **This section used to be dated 2026-09-08 and to say the primary source was
unreachable. It was read directly this time**, from
`developer.android.com/developer-verification`.

> _"These protections begin for users installing apps from participating stores
> (Google Play, HONOR App Market, OPPO App Market, Galaxy Store, Palm Store,
> V-Appstore, GetApps) in Brazil, Indonesia, Singapore, and Thailand, on
> certified devices running Android 7+. In 2027, we'll expand this globally to
> all apps on certified devices."_

| Milestone | What |
| --- | --- |
| August 2026 | developer APIs, limited-distribution accounts and the power-user "advanced flow" launched |
| **2026-09-30** | regional enforcement in Brazil, Indonesia, Singapore and Thailand |
| 2027 and beyond | global, on all certified devices |

Two things the 2026-09-08 note did not have, both of which matter to the
direct-APK route:

- **Limited distribution accounts exist and are small.** Google's own wording is
  that students, teachers and hobbyists can "share apps with up to 20 devices
  without a government-issued ID or registration fee". Twenty devices is a test
  group, not a distribution channel.
- **There is an Android Developer Console for apps distributed only outside
  Play**, and an "advanced flow" so that "power users can sideload apps from
  unverified developers". Neither has been exercised by anybody here.

F-Droid's open letter (2026-02-24) calls the requirement existential and states
that apps from unregistered developers will simply fail to install. **This
threatens F-Droid and direct-APK distribution, which is otherwise the natural
home for an AGPL app.**

⚠️ **This is a dated observation, not a live status**, and the regional
enforcement date above is a fortnight after the check. Re-read the primary
source before relying on any of it. This issue does not solve the problem; it
records it, so a distribution channel closing is not a surprise.

## 6. The release workflow

[`.github/workflows/release.yml`](../../.github/workflows/release.yml), triggered
by a `v*` tag and by `workflow_dispatch`.

Deliberately a **separate workflow** from `rules.yml` rather than a job inside
it. docs/agents/ci.md §4c's warning — that a second job reports under a different context
and cannot block a merge — is about _gates_, and this is not a gate: it runs on a
tag, after review, and blocking a merge is not its purpose. Adding it to
`rules.yml` would run an Android build on every pull request, which is minutes of
runner time for a check nothing depends on.

It builds unsigned unless `ANDROID_KEYSTORE_BASE64` is present, so a fork can run
it and get an installable debug artefact without holding any secret — **except on
a tag, where a missing secret is now a hard failure.** Without that clause a tag
pushed after the secret had been rotated or dropped built `assembleDebug` and
published `app-debug.apk` as the release: signed with the debug key whose private
half is in every Android SDK on earth, under a version number, with every step
green.

⚠️ **The step that reads the artefact is the one worth knowing about.**
`assembleRelease` exiting 0 does not mean the APK is signed — injected signing
properties AGP ignores produce `app-release-unsigned.apk` and a successful build
— so the workflow verifies the packaged file with `apksigner` and refuses an
APK that is unsigned or carries the Android debug certificate. It reads the
target API level out of the same file with `aapt2`, which is the only copy of
that number Play ever sees.

`apksigner` rather than `jarsigner`: `minSdkVersion` is 24, so AGP may sign with
the v2 and v3 schemes alone, and `jarsigner` reports an unsigned jar for a
perfectly signed APK.

⚠️ **Three of its four signing inputs are secrets and the fourth deliberately is
not.** The key alias is a repository variable; §9 is why, and what happens to a
build whose alias is missing.

Every run uploads the APK as a workflow artefact, so the pipeline can be
exercised and the result installed **without cutting a tag** — which is what §8
is for. The GitHub Release step still runs only on a tag.

**It builds an Android App Bundle too** ([#958](https://github.com/openzigs/onyourleft/issues/958)),
because Play accepts a new app only as an `.aab`. Since
[#1745](https://github.com/openzigs/onyourleft/issues/1745) `bundleRelease` runs
in a second Gradle invocation after `assembleRelease`, through the one shell
function that adds the injected signing properties, so both are signed; an
unsigned run builds `bundleDebug` after `assembleDebug`. Two invocations
because the two carry different web assets: the web client is built once per
channel (`VITE_OYL_RELEASE_CHANNEL`, `direct` for the APK and `play` for the
bundle), so the app's About page can name the channel it came from (§11). A
second step verifies the bundle as the first verifies the
APK: signed (`jarsigner -verify`, whose verdict is read from what it prints,
because ⚠️ **it exits 0 on an unsigned file**, and since #1745 also refused when
it warns of **unsigned entries**, which it prints beside `jar verified.` with
exit 0; `-strict` is not used because the upload key's self-signed and
no-timestamp warnings would fail every run), not with the Android debug
certificate (`keytool -printcert -jarfile`), and targeting at least the `REL002`
floor, read out of the bundle's own manifest with
[bundletool](https://github.com/google/bundletool) `dump manifest`. `aapt2 dump
badging` reads only an APK. bundletool is fetched from Google's release, pinned
by version and SHA-256. The bundle is uploaded as the `android-aab` workflow
artefact and **nowhere else**: not to Play, which would need a Play
service-account credential (a separate decision), and not to the GitHub
Release, because nobody can install an `.aab` directly.

## 7. The target API level, and where the floor is stated

Google Play requires new apps and updates to target **Android 16 (API 36)**.
#95 recorded that sources disagreed on the date; checked 2026-09-16, the date is
**2026-08-31** for new apps and updates, with an extension available to
2026-11-01. It is already past, which is why the floor is not negotiable.

The number is stated in three places and `release-pipeline.test.ts` asserts they
agree:

| Where | How |
| --- | --- |
| `android/variables.gradle` | `targetSdkVersion = 36` — what the build applies |
| `scripts/check-repo-rules.sh` | `MINIMUM_TARGET_SDK=36` — `REL002`, on a bare clone |
| `.github/workflows/release.yml` | `MINIMUM_TARGET_SDK: '36'` — read back out of the packaged APK |

⚠️ **`REL002` used to read `variables.gradle` alone, take the first match in it,
and pass silently if the file was absent.** That is the #142 shape (docs/agents/accessibility.md
§4e): a selector asserted to exist rather than discovered. Four regressions were
green under it and each is now a fixture — deleting `variables.gradle` and
inlining the values, a literal in `app/build.gradle` overriding the ext
property, a lower value appended below a compliant one, and AGP's current
`targetSdk` spelling.

## 8. Getting an APK, and cutting a release

**To exercise the pipeline without releasing anything:**

```bash
gh workflow run release.yml --ref <branch>
gh run list --workflow=release.yml --limit 1
gh run download <run-id> --name android-apk    # the APK, signed if the secrets are set
adb install -r <the .apk>
gh run download <run-id> --name android-aab    # the App Bundle, for Play Console (§11)
```

That is the path to #95's definition of done. It needs no tag, creates no
release, and the artefact is the same file a tag would publish.

### Before every release tag — the tile host's retention is what the policy says

⚠️ **Do this before pushing any `v*` tag, every time.** Two filed statements rest
on it: the Data Safety **approximate location** row (`src/android/data-safety.ts`)
and the privacy policy's tile paragraphs (`docs/privacy-policy.md`). Both say
that Cloudflare, which serves `tiles.openzigs.com` for us, keeps a record of
each map request — the client IP address, the time and the device or browser
type, **not which part of the map** — that this project's Cloudflare account can
see for **up to 7 days**, and that no further logging, log export or analytics
of those requests is turned on. Both also give the one exception: a routing
graph file's name says which square of the routing map was read. Nothing in
this repository can check that: it is the Cloudflare account's plan and
settings, and what the app's requests look like on the wire.
`apps/web/src/privacy/no-network.test.ts` checks that the two documents name
the host, the 7 days and the exception, and that the table below matches the
app's defaults. It does not check that the 7 days is still true.

**What was measured** ([#558](https://github.com/openzigs/onyourleft/issues/558),
2026-09-26, read-only through the Cloudflare API): the zone `openzigs.com` is on
the **Free** plan; its standard HTTP analytics (`httpRequestsAdaptive`, present on
every zone and not switchable off) hold per-request records for
`tiles.openzigs.com` with `clientIP` and `clientRequestPath`; Logpush is not
available on the account; the R2 bucket has no event notifications and its
`r2.dev` address is disabled; Web Analytics is on for the zone but injects its
beacon into HTML responses only, so tile responses are not measured by it.
Then, the same day (#559's review), `httpRequestsAdaptiveGroups` on the zone,
filtered to host `tiles.openzigs.com` over the last 23 hours and grouped by
`clientRequestPath`: every request the app made had **one** path,
`/basemap-us-20260914.pmtiles` (26 requests). The other paths were scanners
(`/.env`, `/robots.txt`, `/sitemap.xml`, `/`) and one test probe
(`/oyl-no-such-archive.pmtiles`). The basemap is a single PMTiles file read with
HTTP `Range` headers, and `Range` is not a field of that dataset, so the record
says nothing about which part of the map a rider looked at.

**The app asks for more paths now than that query saw.** Read from the source on
2026-12-24 ([#4830](https://github.com/openzigs/onyourleft/issues/4830)), not
measured again at Cloudflare. A release build asks `tiles.openzigs.com` for
these and nothing else:

| Path | Asked for when | What the path says about where |
| --- | --- | --- |
| `/basemap-us-oyl-20261031.pmtiles` | a map is drawn, a route is read for the realistic world, or an open-world ride goes on | nothing: one file, read by byte range |
| `/terrain-us-mapterhorn-20260911.pmtiles` | a route is drawn or redrawn (#2013), or an open-world ride goes on (#2899) | nothing: one file, read by byte range |
| `/routing/oyl-bicycle-8ccb914d362b/manifest.json` | a drawn route follows roads and no instance routes it (#2734) | nothing: the same file wherever the route is |
| `/routing/oyl-bicycle-8ccb914d362b/config.json` | with the manifest | nothing: the same file wherever the route is |
| `/routing/oyl-bicycle-8ccb914d362b/tiles/2/…/<id>.gph` | the route search reaches that square | **which square**, a quarter of a degree a side, about 28 by 22 km |
| `/routing/oyl-bicycle-8ccb914d362b/tiles/1/…/<id>.gph` | the same | a larger square, 1 degree a side |
| `/routing/oyl-bicycle-8ccb914d362b/tiles/0/…/<id>.gph` | the same | a larger square, 4 degrees a side |

`apps/web/src/privacy/no-network.test.ts` fails when a default moves, or a new
URL on that host is written in the client's source, and this table does not say
so. The `config.json` and `tiles/` names are made inside `valhalla-browser`, so
`apps/web/browser/routing.browser.spec.ts` holds those rows to what the real
engine asks for, on a small test graph with no level 0. An installed build keeps
asking for the names it was built with: 0.9.0 asks for the first two files and
has no routing graph.

In the Cloudflare dashboard, for the zone and the R2 bucket serving
`tiles.openzigs.com`, confirm:

1. **The plan** is still **Free** (or Pro). Retention of the zone's analytics
   follows the plan — Cloudflare's
   [Security Analytics availability table](https://developers.cloudflare.com/waf/analytics/security-analytics/)
   gives *"up to the last 7 days"* for Free and Pro, 31 days for Business and 90
   for Enterprise.
2. **Logpush** is still unavailable, or has no job whose dataset covers
   `tiles.openzigs.com` (HTTP requests, R2 access, or any other dataset that
   carries the request URL or client IP). A Logpush job keeps requests for as
   long as its destination does, which the policy does not say.
3. **Web Analytics** is still limited to HTML pages — no beacon or rule covers
   the tile host — and no Logs or Log Explorer product stores its requests, and
   the bucket has no R2 event notification that records them.
   If the Worker of `apps/map-host` is in front of the host
   ([ADR 0124](../../docs/adr/0124-a-hard-daily-ceiling-on-map-requests.md)), its *Settings* →
   *Observability* must still show logs and traces off: a Worker's log names every path asked for.
4. **The kept record says no more about where than the filed answers do.** The
   record holds only what somebody asked for, so first use a build of the commit
   to be tagged, freshly installed so that nothing is cached. A fresh install
   has no ride: import one that has GPS (*Files* → *Import*) and open its map.
   Then draw a route that follows roads with no instance connected, inside the
   area the routing graph covers. That area is the `coverage` box in the
   `manifest.json` of the table: west, south, east and north, in degrees. Do not
   write in public which state it is. Then re-run the query above:
   `httpRequestsAdaptiveGroups` on the zone, filtered to
   `clientRequestHTTPHost: "tiles.openzigs.com"` over the last day, grouped by
   `clientRequestPath`. The basemap, the terrain archive and at least one
   `tiles/2/` file must be there, and every path must be one of these:
   - **a path in the table above**, or the same file under the name an earlier
     release still in use was built with. This passes, and several different
     `.gph` files are expected;
   - **a scanner or a probe**, explained as one;
   - **anything else is a new request of the app's, and the step fails** until
     the table, the approximate-location `why` and the privacy policy name it.

   ⚠️ **What matters in a new path is how small a place it names.** The filed
   answers say that nothing in the record names a place more finely than the
   routing graph's squares, about 28 by 22 km. If a path or a query string does
   (a z/x/y tile server, one file per smaller region, a finer routing graph),
   the kept record says more about where a rider looked than they were told:
   every sentence that says *"not which part of the map"*, and the ones that
   give the squares' size, must change before the tag. Under 3 km², where Play
   draws the line, it is **precise** location (a z15 map tile is 0.64–1.23 km²),
   so the precise-location row must say it too.

   ⚠️ The `.gph` paths in the result are places somebody drew a route. Do not
   paste them into the release's notes, an issue or a pull request.

Record the date and who checked in the release's notes. Last done on 2026-12-28,
before `v0.10.0`.

⚠️ **A tag is when this is checked, not the only time it has to be true.** The
filed answers describe every build already installed, so a plan change or a
logging setting switched on between tags makes them false for riders who never
update. Treat any change to the Cloudflare account's plan, logging, Logpush or
analytics settings as needing this same check at the time it is made, and re-run
it at least once a quarter. A public deployment of `apps/web/dist`, if one ever
exists, reaches the same host and is covered by the same answer without passing
through a tag.

**If any of them has changed** — the plan moved to Business (31 days) or
Enterprise (90), a Logpush job or other store now keeps the requests, Web
Analytics now covers the tiles, or the app asks for a path that step 4's table
does not list, or one that names a smaller place than the table says — either
put it back before tagging, or do all of these before the tag, not after:

- change the approximate-location row's `why` in `src/android/data-safety.ts`
  to say what is kept, for how long and by whom — and, if step 4 found a path
  that names a place under 3 km², the precise-location row too — and re-file
  the Data Safety form in Play Console to match;
- change every place in `docs/privacy-policy.md` that describes the record (the
  short version, the paragraph on open-world rides after it, *Location*, and
  *What leaves the device*), and the *Ride map* sentences in
  `apps/web/src/views/settings/MapsGroup.tsx`, to the same period, the same
  store and the same paths;
- update the retention the tests look for in
  `apps/web/src/privacy/no-network.test.ts` and
  `src/android/data-safety.test.ts`, and step 4's table;
- land all of it in one pull request, because the policy, the app and the form
  must agree (§4).

**The stored light's notice needs its files in the same release**
([#4846](https://github.com/openzigs/onyourleft/issues/4846)). The credits screen opens
`apps/web/public/licences/light-ODbL.txt`, which offers the light files in `apps/web/public/light`.
The Central Park loop's are committed. Were none there, `release.yml` on a `v*` tag, and
`ios-release.yml` on a tag or for `app-store`, would stop before building (`tools/light-notice.sh`).
A TestFlight build off a tag is not stopped: its run shows a warning. Trial runs say nothing.

**To cut a release:** push a `v*` tag, **after the step above**. The same job runs, and the GitHub Release
step publishes the APK as a release asset — the AGPL-native distribution path,
independent of any store (#95's sixth criterion), and the one §5 says is under
threat. Done three times, each with `app-release.apk`: for `v0.9.0` on 2026-11-26, run
[45838994420](https://github.com/openzigs/onyourleft/actions/runs/45838994420)
published [the release](https://github.com/openzigs/onyourleft/releases/tag/v0.9.0),
for `v0.10.0` on 2026-12-29, run
[52534572589](https://github.com/openzigs/onyourleft/actions/runs/52534572589)
published [its own](https://github.com/openzigs/onyourleft/releases/tag/v0.10.0),
and for `v0.11.0` on 2027-01-01, run
[53192494649](https://github.com/openzigs/onyourleft/actions/runs/53192494649)
published [its own](https://github.com/openzigs/onyourleft/releases/tag/v0.11.0).

### The version, and the first tag ([#3221](https://github.com/openzigs/onyourleft/issues/3221))

**0.9.0 was published first** (owner ruling 2026-11-25: 0.9.0, not 1.0.0): the
tag `v0.9.0` and its GitHub Release on 2026-11-26, Google Play with
`versionCode` 1, and the App Store on 2026-12-14 (§15). **0.10.0**, with
`versionCode` 2 ([#4809](https://github.com/openzigs/onyourleft/issues/4809)),
was published on 2026-12-29: Google Play, the App Store, and the tag `v0.10.0`
with its GitHub Release.

**0.10.1 has not been sent out** ([#5081](https://github.com/openzigs/onyourleft/issues/5081)).
It is 0.10.0 with the exports that save a file
([#5068](https://github.com/openzigs/onyourleft/issues/5068)), on the branch `release/0.10.1`, with
`versionCode` 3 and no tag. The maintainer decided on 2026-12-30 that **0.11.0** is the next release
and 0.10.1 only a fallback, so its number is not on `main` but its code is kept: 0.11.0 has
`versionCode` 4 ([#5171](https://github.com/openzigs/onyourleft/issues/5171)).

**0.11.0 is published on GitHub**: the tag `v0.11.0`, on `main`, and its GitHub Release, both on
2027-01-01. This file does not record a store build or a submission of it yet.

**0.11.1** has `versionCode` 5 ([#5327](https://github.com/openzigs/onyourleft/issues/5327)). The
numbers are all `main` has of it: no tag and no release.

The version is stated four times and the tag is a fifth statement of it:
`versionName` in `apps/mobile/android/app/build.gradle`, `version` in
`apps/mobile/package.json` and the two `MARKETING_VERSION` lines of the Xcode
project (§14) must be equal, and a `v*` tag must be `v` plus that number. The
workflow's first step after `setup-java` ("Check the release tag names the app's
version") fails a tag that does not match the first two, and
`src/android/release-pipeline.test.ts` and `src/ios/release-pipeline.test.ts`
fail a change in which any of the four disagrees. The tag is pushed by the
maintainer, not by a pull request.

`versionCode` is a different number with a different rule: Play refuses an
upload whose code it has already seen, so **every later Play upload needs
`versionCode` raised by one**, whether or not `versionName` changed. Play has
seen `1`, with 0.9.0, and `2`, with 0.10.0; `3` is kept for 0.10.1. Raise it in
the same pull request that changes `versionName`, and add the pair as a new row
of `VERSION_CODES` in `tools/version-codes.mjs`.

`node apps/mobile/tools/version-codes.mjs` runs on every pull request and in the
merge queue ([#5101](https://github.com/openzigs/onyourleft/issues/5101)). It
fetches every `v*` tag's `build.gradle` from `origin` into a throwaway clone, so
it needs no tags in the checkout, and fails when `build.gradle` has a code that a
tag of another version used, a code the list keeps for another version, or a pair
that is not in the list. It also fails when it cannot reach the tags, finds none,
or misses one the list says was published. ⚠️ No check can ask Play: a second
upload of the same version needs its row added by hand, and a row whose build
was uploaded is never edited.

### A release branch, for a fix that cannot wait for `main`

As 0.10.1 was made:

1. Branch `release/X.Y.Z` from the last release's **tag**, not from `main`.
2. Bring only the fix: cherry-pick its commits from `main`, where it was reviewed and merged first.
3. On the branch, raise the version in its four places and `versionCode` to the next free one, and
   add the pair to the branch's `VERSION_CODES`. At the same time, add it to `VERSION_CODES` on `main`
   as `reserved: true`, so no other release can take the code.
4. Tag the branch's head, not `main`, and release from the tag as above. ⚠️ **Such a tag cannot
   become the browser version.** `web-app-release.yml` refuses a tag that is not on `main` ("is not on
   main"), so riders in a browser get the fix with the next release tagged on `main`.
5. **Bring it back.** Once the tag is pushed, remove `reserved` from the row on `main`, and say here
   and in §15 what was published. `main`'s own version stays above the branch's. The branch itself is
   not merged, because its fix came from `main`.
6. If it is not sent out, the row stays `reserved`. The code is not used for anything else.

## 9. Why the key alias is a repository variable and not a secret

[#338](https://github.com/openzigs/onyourleft/issues/338).

`ANDROID_KEY_ALIAS` was an Actions secret whose value is the ordinary English
word **`upload`**. Actions redacts every occurrence of a secret's *value* from a
workflow log, so that word was blanked out of every line of every release run
that contained it. Read from
[35162828363](https://github.com/openzigs/onyourleft/actions/runs/35162828363),
the second run there has ever been:

```
Decode the *** key, if this repository has one
Run actions/***-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a
```

The second line is the one worth staring at. CLAUDE.md §8 requires every action
to be pinned to a commit **so that a reader can audit what runs**, and the
masking took the action's own name out of the audit trail. "Upload" is one of
the commonest words in a release pipeline's vocabulary — `upload-artifact`,
"uploading", "failed to upload the asset" — and every one of those renders with
a hole in it, in the log somebody is reading *because the release went wrong*.

⚠️ There is a second cost and it is the larger one: a reader who sees `***`
reasonably assumes a real credential was nearly leaked there. **Masking that
fires on a non-secret trains people to ignore masking.**

**The alias is not a credential.** It names an entry inside the keystore. It
opens nothing without the store and key passwords, which are still secrets and
stay that way. So it is now a repository **variable**, which Actions does not
redact, and `release-pipeline.test.ts` asserts that `release.yml` reads exactly
three `secrets.*` and takes the alias from `vars.*`.

### Moving the reference is not the fix on its own

⚠️ **The runner masks every secret in the job's map whether the workflow
references it or not.** A workflow that has stopped reading
`secrets.ANDROID_KEY_ALIAS` still gets its logs redacted while that secret
exists, so **deleting it is the operative step**.

⚠️ **That claim is reasoned from GitHub's documented behaviour and has NOT been
measured here**, which is what §10 is for: it is a procedure with empty result
cells, in the shape `docs/validation/` uses, because the change that proves it
is a change to this repository's Actions settings and no pull request can make
it. §10 is also where the migration itself is written down.

⚠️ **Since 2026-09-17 half of that is measured, and a reader who remembers the
paragraph above as the whole story is reading the old file** (noted 2026-09-30,
#955). With the secret deleted, run
[35213089600](https://github.com/openzigs/onyourleft/actions/runs/35213089600)
shows `upload` unmasked everywhere §10 looks. What was NOT measured is the
other half — the variable set and the secret still present — because both
changes were made before any run read them.

### What happens to a build with no alias

A keystore present and an empty alias is now a **hard failure** in the signing
step. It deliberately does not fall through to the unsigned branch: that branch
exits 0, so a repository that had lost its alias would build `assembleDebug`,
pass every step and look exactly like a successful signed run. #338 warns about
that shape in its own acceptance criteria, and it is the reason the signing
step's script is lifted out of the workflow and **executed** in
`release-pipeline.test.ts` rather than read as text — a guard that cannot fire
greps the same as one that can.

### The key itself is untouched

#338 proposed renaming the alias in the keystore with `keytool -changealias`.
Under a variable there is nothing to rename: the word is no longer a redaction
trigger anywhere, so the cheapest fix got cheaper still. **Nothing in this
change opens the keystore**, and §10 proves it from the artefact rather than
asserting it.

⚠️ If the alias is ever renamed anyway, it is `keytool -changealias` and
**never** a regenerated keystore. Under direct-APK distribution the key *is* the
app's identity: Android refuses an update signed by a different key, so a new
key means every existing installation must be uninstalled first — and in a
local-first app that is the rider's whole ride history.

## 10. The alias migration — procedure, **run on 2026-09-17**

**Status:** written 2026-09-17 with [#338](https://github.com/openzigs/onyourleft/issues/338),
and run the same day. **Not an ADR and not a spike**; it decides nothing, and it
ages.

⚠️ **This section used to be headed "not yet run", with every result cell empty
and a warning that the next release run would fail at the signing step; a
reader who remembers that is reading the old file** (corrected 2026-09-30,
#955, from `gh variable list`, `gh secret list`, `gh run list --workflow
release.yml` and the run logs). What the repository's settings say now:

| Setting | State, read 2026-09-30 |
| --- | --- |
| Variable `ANDROID_KEY_ALIAS` | set, 2026-09-17 09:05:22 UTC |
| Secret `ANDROID_KEY_ALIAS` | **absent**: the secrets are `ANDROID_KEYSTORE_BASE64` (2026-09-17 10:56:12), `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_PASSWORD` (2026-09-16) |

⚠️ **The first run after the variable was set failed, and not at the guard.**
[35203263648](https://github.com/openzigs/onyourleft/actions/runs/35203263648)
(09:06 UTC) failed at *Assemble*: the keystore then in `ANDROID_KEYSTORE_BASE64`
held no key under the alias the variable names. `ANDROID_KEYSTORE_BASE64` was
set again at 10:56:12, and the run after it passed — with the same certificate
digest as before, which step 3 below is the check for. Which keystore change
was made is not in any log, and this document does not guess it.

Needs somebody who can write the repository's Actions settings. It is two
commands and a workflow run.

### 1. Move the alias out of the secret store

```bash
# The alias inside the keystore, UNCHANGED. `keytool -list -keystore <the .jks>`
# prints it if nobody remembers; do not open the keystore for any other reason.
gh variable set ANDROID_KEY_ALIAS --body '<the alias>'
gh secret delete ANDROID_KEY_ALIAS
```

⚠️ **Both**, in that order. The variable alone leaves the logs redacted — the
runner masks every secret in the job's map whether the workflow reads it or not
— and the deletion alone breaks signing.

### 2. Run the pipeline and read the log

```bash
gh workflow run release.yml --ref main
gh run list --workflow=release.yml --limit 1
gh run view <run-id> --log | grep -nE '\*\*\*|signed=|SHA-256'
```

| What to read | Expected | Result |
| --- | --- | --- |
| The signing step's name in the job list | `Decode the upload key, if this repository has one`, with no `***` | as expected |
| The artefact step's name | `actions/upload-artifact@043fb46d…`, with no `***` | as expected: `Download action repository 'actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a'` |
| `signed=` in the signing step | `signed=true`, **not** `signed=false` | `SIGNED: true` in the environment of *Assemble* and *Verify the artefact*, which read that output (the line itself goes to `$GITHUB_OUTPUT`, not the log) |
| The `Verify the artefact` step | `Signed as required, targeting API 36` | `Signed as required, targeting API 36.` |
| Run id | | [35213089600](https://github.com/openzigs/onyourleft/actions/runs/35213089600), `main`, `workflow_dispatch`, 2026-09-17 10:56 UTC, success |

⚠️ **The `signed=true` line is the one that cannot be skipped.** The unsigned
fallback also exits 0 and also uploads an APK, so a run that quietly stopped
signing is green and looks identical in the run list.

### 3. Compare the certificate, before and after

Nothing in #338 opens the keystore, so the key cannot have changed — but the
proof is free, because the workflow already prints it. `apksigner
verify --print-certs` runs on every build and its digest is a property of the
key, not of the pipeline.

| Run | Certificate SHA-256 |
| --- | --- |
| Before — [35162828363](https://github.com/openzigs/onyourleft/actions/runs/35162828363), 2026-09-16 | `1e9206a0b8836da33abc98a484a282e8f4f416afbeefa5c5c8c87bc5f8ad9369` |
| After — [35213089600](https://github.com/openzigs/onyourleft/actions/runs/35213089600), 2026-09-17 | `1e9206a0b8836da33abc98a484a282e8f4f416afbeefa5c5c8c87bc5f8ad9369` — **the same** |

A certificate fingerprint is public by design: it travels inside every APK
signed with the key. It is the password and the keystore that are secret, and
neither is here.

⚠️ **A different digest means the key changed**, which under direct-APK
distribution means every existing installation can no longer be updated in
place — §9's last paragraph. Stop and work out what touched the keystore before
publishing anything.

## 11. Google Play: the App Bundle, Play App Signing, and what the owner enters

[#958](https://github.com/openzigs/onyourleft/issues/958). §6 says how the
workflow builds and verifies the `.aab`; this section is what it is for.

### Play App Signing: the `oyl-upload` key is the upload key

The app uses **Play App Signing**. Google generates and holds the **app signing
key**, and that is the key every install from Play is signed with. The existing
key in CI, alias `oyl-upload` (§9), is the **upload key**: it signs the `.aab`
this repository uploads, and Play checks that signature and then re-signs what
it serves. Nothing about Google's key is, or ever will be, in this repository
or in its secrets.

⚠️ **So a Play install and a direct-download install cannot update each other.**
The APK on a GitHub Release, and the `android-apk` workflow artefact, are signed
with the **upload key**, not Play's key. Android refuses an update whose
signature differs from the installed app's, so:

- a rider who installed from Play cannot update to a GitHub-Release APK, and a
  rider who installed a GitHub-Release APK cannot update from Play;
- moving from one to the other means **uninstalling first**, which deletes the
  app's data, and the device is where a rider's rides are (CLAUDE.md §1). Export
  or sync before switching.

Both channels remain, and since [#1745](https://github.com/openzigs/onyourleft/issues/1745)
each place a rider meets the app says which channel it is and that they do not
mix: the README's *Installing the Android app*, every GitHub Release's notes
(`apps/mobile/release-notes.md`, the release step's `body_path`), the Play
listing's full description (the paragraph below), and the app's own About page,
which reads the channel from the build (`VITE_OYL_RELEASE_CHANNEL`, §6) rather
than from any typed string. `release-pipeline.test.ts` pins the sentence in the
first three. A lost upload key can be reset through
Play Console support, because Google holds the signing key; a lost upload key
still ends direct-APK updates for good, which is §9's last paragraph.

### The first signed bundle

| Run | What |
| --- | --- |
| [40420499350](https://github.com/openzigs/onyourleft/actions/runs/40420499350), 2026-10-26, `workflow_dispatch` on `feature/issue-958-play-app-bundle` | Built `app-release.aab`; `jarsigner` printed `jar verified.`; signer `CN=On Your Left, OU=Development, O=openzigs, C=US`, SHA-256 `1E:92:06:A0:…:AD:93:69`, **the same key** as §10's APK digest; *"Bundle signed as required, targeting API 36."*; uploaded as `android-aab` |
| [40420566672](https://github.com/openzigs/onyourleft/actions/runs/40420566672), 2026-10-26, throwaway branch (deleted) | The red demonstration: `bundleRelease` run in a second Gradle invocation without the injected signing properties. The APK step still passed; the bundle step printed `jar is unsigned.` and failed with *"The release App Bundle does not verify as signed."* |

To get one: `gh run download <run-id> --name android-aab` (§8). That file goes
to Play Console by hand.

### The privacy policy against Play's User Data policy

Read on 2026-10-26 from `support.google.com/googleplay/android-developer/answer/10144311`:

> _"The entity (for example, developer, company) named in the app's Google Play
> store listing must appear in the privacy policy or the app must be named in
> the privacy policy."_

and the policy must carry _"developer information and a privacy point of contact
or a mechanism to submit inquiries."_ [`docs/privacy-policy.md`](../../docs/privacy-policy.md)
opens by naming the app (_"the policy for the On Your Left Android app
(`dev.openzigs.onyourleft`)"_) and has a **Contact** section giving
privacy@openzigs.com. That meets both, so **no wording change is made**. The owner
ruled on 2026-09-30 that the policy does **not** name Zylos Labs LLC; any change
to its wording is held for the owner's approval. On 2026-12-08 the owner ruled
that the policy's hosted-instance section names Zylos Labs LLC as that service's
operator (#3515), and moved the contact address to the one above.

### What the owner enters in Play Console (no pull request)

**0.9.0 and 0.10.0 are published** (§8). A ticked line is one that
[the public listing](https://play.google.com/store/apps/details?id=dev.openzigs.onyourleft)
shows, read on 2026-12-24, before 0.10.0. An unticked line is one the listing
cannot show, at least in part, and nothing here records: ⚠️ **unticked there means not
recorded, not "not done"**, and the owner confirms it in Play Console.

**Read in Play Console on 2026-12-31** ([#3754](https://github.com/openzigs/onyourleft/issues/3754#issuecomment-8267153813)):
no declaration under *App content* is waiting. Data safety shows 7 kinds of data, which
are the seven of Play's categories that `src/android/data-safety.ts` says something is
collected in. A line ticked from that reading says so.

- [x] Create the app: name _On Your Left_, default language, **app** (not game), **free**.
      The listing is under *Health & Fitness*, and free.
- [x] Store listing: short and full description, 512 px icon, 1024×500 feature
      graphic, phone and tablet screenshots. The listing shows 18 screenshots, and
      not which are the tablet's. Whenever it changes, hold every word and
      screenshot to §4's wording checklist.
      The full description carries this paragraph (#1745), word for word:

      > This is the Google Play copy of On Your Left. The app is also offered as
      > a direct download from its releases on GitHub, and the two copies cannot
      > update each other. Moving from one to the other means uninstalling the
      > app first, and uninstalling deletes the rides on the device: export
      > them, or sync them with an instance, before you switch.
- [x] Privacy policy URL: `PRIVACY_POLICY_URL` from `apps/web/src/privacy/policy.ts`,
      never one typed by hand (§4).
- [x] Data Safety, for 0.9.0: the answers in `src/android/data-safety.ts` at the
      tag `v0.9.0`, with the two section answers of 2026-09-30 (§4): **encrypted
      in transit: Yes**, except a picture or a ride's numbers sent to the rider's
      own computer; **deletion: Yes**, in the app or by email (#906). The listing
      shows both answers as a plain yes, without the exception or how to ask.
- [ ] Data Safety, **with 0.10.0**: what `src/android/data-safety.ts` says
      differently from the tag `v0.9.0`. Enter each from that file, never typed by
      hand:
      - **Email address** is now collected: optional, not shared, for *Account
        management* ([#3754](https://github.com/openzigs/onyourleft/issues/3754)).
        **Entered**: the listing shows it so, read on 2026-12-29.
      - **The deletion contact** is now privacy@openzigs.com, `DELETION_REQUEST_EMAIL`
        ([#4078](https://github.com/openzigs/onyourleft/issues/4078)).
      - **Approximate location**: the answers are the same, but the explanation
        (the `why`) now also covers following roads on a drawn route (#2734). It
        already covered a drawn route's heights at `v0.9.0` (#2013), and whether
        that was entered, as the owner ruled on 2026-11-24, is not recorded.

      The listing shows neither the contact nor the explanation.
- [x] Data Safety, account deletion: the app lets a rider create an account (on
      an instance), so answer that it does, and paste `ACCOUNT_DELETION_URL`
      from `apps/web/src/privacy/policy.ts` into the delete-account URL field,
      never one typed by hand (§4, #906). The form has the address, read in Play
      Console on 2026-12-31; the listing does not show it.
- [x] Health apps declaration (§4). Filed on 2026-11-25, read in Play Console on
      2026-12-31.
- [x] Content rating questionnaire. The listing says *Everyone*, with *Users Interact*.
- [x] Target audience: **adults; not likely to be accessed by children** (owner
      ruling). The target age group is 18 and over, read in Play Console on
      2026-12-31.
- [ ] App access: the core app needs no sign-in; features behind an instance
      sign-in need the rider's own instance, which a reviewer does not have. Not
      recorded.
- [ ] Play App Signing. Google enrols a new app in it with a key of its own
      making, which is what the top of this section rests on. The owner confirms on
      Play Console's app signing page that this default was kept: the listing does
      not show it, nor whether the bundle went through the **internal testing**
      track first.

Not in scope here: uploading to Play from CI (a Play service-account
credential, a separate decision), and iOS (§12 to §15).

## 12. iOS: export compliance in App Store Connect ([#1777](https://github.com/openzigs/onyourleft/issues/1777))

**Answered 2026-11-29**, drafted for the organisation, which answers the questionnaire (D-1, owner
ruling on [#15](https://github.com/openzigs/onyourleft/issues/15), 2026-10-27). **0.9.0 went to the
App Store on the value below** (§15): build 501's source has it in `Info.plist`, and with it there
App Store Connect does not ask the questions. ⚠️ Nothing here records that anybody answered the
questionnaire by hand, or that counsel read these answers. A different answer, from the owner or
from counsel, is a change to the record below, and CI then fails until `Info.plist` follows it.

### What the app encrypts, and what executes it

Read from the tree on 2026-11-29. **Every algorithm is executed by the operating system**: by
WebKit, which runs the web view, or by an Apple framework. The app ships no cryptography of its own
and no third-party cryptography library: no `@noble/*`, `hpke-js`, `tweetnacl`, `libsodium`,
`node-forge`, `crypto-js`, `jose` or `@peculiar/*` in any `package.json` under `apps/` or
`packages/`.

| Use | Algorithm and standard | Executed by |
| --- | --- | --- |
| HTTPS to the rider's instance and to the tile host | TLS (RFC 8446) | WebKit's networking, in the web view |
| End-to-end messages to the instance (ADR 0047) | HPKE (RFC 9180): DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-128-GCM | `crypto.subtle` in the web view: X25519 `deriveBits`, HMAC-SHA-256 `sign`, AES-GCM `encrypt` and `decrypt` (`packages/store/src/hpke-web-crypto.ts`) |
| The device identity's signatures (ADR 0019, ADR 0047) | Ed25519 (RFC 8032) | `crypto.subtle` in the web view (`packages/store/src/web-crypto.ts`) |
| Content hashes | SHA-256 (FIPS 180-4) | `crypto.subtle` `digest`; Capacitor's own `CommonCrypto` call (`AppUUID.swift`) |
| The side-camera link (ADR 0033) | WebRTC's DTLS-SRTP | WebKit's WebRTC |
| Bluetooth to the trainer and sensors | the link layer's pairing, when a device asks for it | CoreBluetooth |

One thing is the app's own code: `packages/domain/src/hpke/` arranges the `crypto.subtle` calls in
the order RFC 9180's key schedule gives, and builds HKDF's two steps from HMAC as RFC 5869 §2.2 and
§2.3 define them. It computes no cipher, no curve and no hash itself; each of those is one call
into WebKit. Answer 2 below rests on that reading, and the alternative is written out with it.

### The questions, the answers, and why

The question wording is as Apple's help pages and developers' reports give it. Nothing here records
that anybody has seen the form for this app, so if App Store Connect ever shows it, the owner checks
each answer against the screen.

1. **Does your app use encryption?** **Yes.** HTTPS and WebCrypto are encryption, and Apple's
   [overview of export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance)
   lists "crypto functionality within Apple's operating system" among the uses that need a
   determination. Answering No would be false.
2. **What type of encryption algorithms does your app implement?** **None of the algorithms
   mentioned above**: neither proprietary algorithms nor standard ones used "instead of, or in
   addition to" the operating system's. The table above is the reason: every algorithm is the
   operating system's. Apple's
   [documentation table](https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption/)
   gives "your app uses encryption limited to that within the Apple operating system" as **no
   documentation required in App Store Connect**.
   - *The alternative reading*: that arranging the WebCrypto calls into HPKE is "implementing" a
     standard algorithm not provided by the operating system. Then the answer is **Standard
     encryption algorithms instead of, or in addition to, using or accessing the encryption within
     Apple's operating system**, the form asks about France, and Apple's table asks for the French
     encryption declaration if the app is distributed there. If that reading is taken, the record
     below becomes whatever the form then says, and `Info.plist` follows it. What the form says
     on that path for a store with France excluded was not confirmed.
3. **Proprietary or non-standard cryptography?** **No.** Every algorithm in the table is published
   by the IETF or NIST. Without it, no CCATS is needed, the case Apple's table gives for
   "proprietary encryption algorithms not accepted by international standard bodies".
4. **The US year-end self-classification report.** Apple's
   [developer documentation](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations)
   still says an app with exempt encryption "might alternatively be required" to file one. The iOS
   research's position (§2.9, for the owner or counsel to confirm) is that the BIS rule of
   2021-03-29 removed that report for mass-market items of this kind. **Not confirmed here**: it is
   a question for #1750 if the owner wants it answered.

The value that follows from answers 1 to 3 is NO: Apple says to set the key to `NO` when the app
"only uses forms of encryption that are exempt from export compliance documentation requirements".
With it in `Info.plist`, App Store Connect stops asking the questions on every upload.

Recorded value: `ITSAppUsesNonExemptEncryption` = `NO`

`node apps/mobile/tools/ios-ci.mjs built-app` reads that line and the **built** app's
`Info.plist` (through `plutil`) in the `ios` shard of `rules.yml`, and fails if they disagree, if
the key is missing, or if this document holds no record or more than one. Change the record and
`ios/App/App/Info.plist` in the same pull request.

### France — open

**Open, owned by the owner** for the organisation, with counsel (#1750) if the owner wants it.
France controls the import and supply of encryption products itself, through ANSSI, and Apple says
so; "secure communications" is one of the categories it names. **Not researched**: whether an app
whose only encryption is the operating system's owes ANSSI a declaration of its own, apart from
anything App Store Connect asks for. On answer 2 Apple asks for no French document. **0.9.0 is not on
the French App Store**: on 2026-12-24 its page there answered 404, while the German one opened. **Nor
is 0.10.0**: on 2026-12-29 the same two pages answered the same, and App Store Connect showed France,
and mainland China, as *Not Available*. Until the owner rules, keep France out. TestFlight testing
(#1779) is not an App Store release in France and does not wait on it.

### When to answer again

Any of these changes answer 2, and so the record:

- a cryptography library in any `package.json` the app's build reaches, or a WebAssembly one;
- a fallback that computes X25519, Ed25519 or AES in JavaScript for a WebKit that lacks them;
- native code of ours, or a new plugin, that calls a cipher of its own rather than Apple's;
- any algorithm no standards body publishes.

## 13. iOS: the App Privacy label in App Store Connect ([#1776](https://github.com/openzigs/onyourleft/issues/1776))

The answers are data, in [`src/ios/app-privacy.ts`](src/ios/app-privacy.ts): one row for every
Play Data Safety row, each naming its Play counterpart. `src/ios/app-privacy.test.ts` fails when the
two stop pairing, when Play re-answers a row that its Apple row was not re-read against, or when an
Apple row says "not collected" where Play says "collected" without a written reason; and
`src/ios/privacy-manifest.test.ts` holds `PrivacyInfo.xcprivacy` to the same rows.

⚠️ **Every row is the owner's answer: Email Address since 2026-12-31** (below), **and every other
row since 2026-11-29**
([#3531](https://github.com/openzigs/onyourleft/pull/3531#issuecomment-7266193110)), as
recommended, with the uncertain rows (Coarse Location, Health, Photos or Videos) declared collected
rather than under-declared; each row records the date and where it was given. Nothing tracks, and
every collected type is *Linked to You* for *App Functionality*.

**The label is entered, all of it.** App Store Connect, read on 2026-12-31, lists 10 types: Name,
Email Address, Health, Fitness, Precise Location, Coarse Location, Photos or Videos, Other User
Content, User ID and Device ID. Email Address is on the published label for App Functionality,
linked to the user and not used for tracking
([#3754](https://github.com/openzigs/onyourleft/issues/3754#issuecomment-8267153813)).
⚠️ **This section used to say that Email Address was missing; a reader who remembers that is reading
the old file.** 0.9.0 and 0.10.0 went out without it: its row was corrected on 2026-12-11, after 0.9.0
was submitted. The iOS app hides the instance (`IOS_OFFERED`), so no rider could enter an address
there in either; the row is declared with the others (§15).

## 14. iOS: building, signing and uploading in CI ([#1778](https://github.com/openzigs/onyourleft/issues/1778), [#1779](https://github.com/openzigs/onyourleft/issues/1779))

[`.github/workflows/ios-release.yml`](../../.github/workflows/ios-release.yml), **iOS release**,
run by hand (`workflow_dispatch`) on `macos-latest` and nowhere else. It builds the app with a new
build number, signs it for the App Store with an App Store Connect API key, reads the signed product
back, keeps the `.ipa` as the run's `ios-ipa` artefact, and **uploads that `.ipa` to App Store
Connect**, where it becomes a TestFlight build (#1779). Nothing else publishes: no GitHub Release, and
no tester is added or build submitted for review from CI. The owner's ruling D-8 on #15: the key in
repository secrets plus `xcodebuild`, with no fastlane and no `match` repository.

### Running it

Actions → **iOS release** → *Run workflow*, from `main` (or from a `v*` tag, which must then name the
app's version), choosing the **channel**: `testflight` (the default) or `app-store`. The app's About
page names the channel it was built for (`apps/web/src/support/release-channel.ts`, #3239). One
binary goes to TestFlight and, once submitted, to the App Store, so the build cannot tell which: pick
`app-store` for the build you mean to submit for review.

### The secrets it reads, by name

| Secret | What it holds |
| --- | --- |
| `ASC_API_KEY_P8` | the App Store Connect API key's `.p8` file, its whole contents |
| `ASC_KEY_ID` | that key's ID |
| `ASC_ISSUER_ID` | the issuer ID of the team's API keys |
| `APPLE_TEAM_ID` | the Apple Developer team's ten-character ID |

The first three were set on 2026-11-29 and `APPLE_TEAM_ID` by run 2 (2026-11-30), which signed. The
workflow refuses to run without any of the four, and it needs the team ID because the archive is built unsigned and records no team, so the export must be
told one (`teamID` in its export options), and `apps/mobile/CLAUDE.md` keeps everything that names
the team out of the repository. It is a secret rather than a variable so that the export's log does
not print it.

### What it does

1. **The version.** Every `MARKETING_VERSION` in `ios/App/App.xcodeproj/project.pbxproj`, `version`
   in `apps/mobile/package.json` and, on a tag, the tag must name one number, or the run stops
   before anything is installed. The project said `1.0` until #1778 set it to the package's `0.9.0`;
   `src/ios/release-pipeline.test.ts` holds the two together in the merge queue.
2. **Xcode** is selected by `DEVELOPER_DIR`, the same one as `rules.yml`'s `ios` shard, and checked
   against Apple's upload floor before the build.
3. **The archive is built unsigned** (`CODE_SIGNING_ALLOWED=NO`). Automatic signing at archive time
   needs a development profile, and a team with no registered device cannot have one: that is what
   the first local TestFlight upload found (comment on #1778, 2026-11-29).
4. **The export signs it**: `xcodebuild -exportArchive` with `method` `app-store-connect`,
   `destination` `export`, `signingStyle` `automatic`, `-allowProvisioningUpdates` and the three
   authentication-key flags, `-authenticationKeyPath`, `-authenticationKeyID` and
   `-authenticationKeyIssuerID` (flag names read from `xcodebuild -help`, Xcode 27.2). Xcode makes
   the distribution profile and the cloud-managed distribution certificate itself.
   `manageAppVersionAndBuildNumber` is off, so the version is the one step 1 compared and the build
   number the one the run derived ("The build number" below).
5. **The key is on disk for that one step**: written to the runner's temporary directory, readable
   by the runner's user alone, immediately before it, and deleted by a step that runs even when the
   export fails. It is written again for the upload (step 8) and deleted again after it.
6. **The signed product is read back** (`tools/ios-ci.mjs signed-ipa`): the `.ipa` is unpacked and
   the app inside it must verify with `codesign`, be signed by an **Apple Distribution**
   certificate, not be debuggable (`get-task-allow`), have the bundle ID `dev.openzigs.onyourleft`
   (D-12) and the package's version, and carry **no entitlement outside the committed allow-list**,
   `RELEASE_ENTITLEMENTS` in `tools/ios-ci.mjs`. Release 1's list has no HealthKit entitlement
   (D-6). The entitlements come from the profile Xcode makes for the App ID, so a capability switched
   on in Apple's portal reaches the app with no change here; this step is where it turns a run red.
   Adding a key to the list is a decision for review, never a fix for a red run. Its build number
   (`CFBundleVersion`) must be the one the run derived (#1779).
7. **The `.ipa` is kept** as the run's `ios-ipa` artefact, before the upload, so a failed upload
   still leaves it to download.
8. **The upload** (#1779): `xcrun altool --upload-app -f App.ipa -t ios --apiKey … --apiIssuer …`,
   the same `.ipa` step 6 read. `altool` finds a key only by its ID, as `AuthKey_<ID>.p8` in a
   directory it searches, so the key is written to `private_keys/` in the runner's temporary
   directory, which `API_PRIVATE_KEYS_DIR` names, just before the upload, and the directory is
   deleted by a step that always runs just after it. `altool` exits 1 on a failed upload, which fails
   the run. App Store Connect then processes the build, which takes minutes and is not waited for:
   the build appears under the app's **TestFlight** tab when it is ready.

### The build number

App Store Connect refuses a second build with a build number (`CFBundleVersion`) it already has for
the version, so every upload must carry a new one. The workflow derives it from the run, in the step
**Derive the build number**: **the run number × 100 + the attempt**. GitHub raises the run number by
one for every run of the workflow, and the attempt by one for every re-run of the same run. Run 3 is
build 301; a re-run of it is build 302; run 4 is build 401.

- Two runs, or two attempts of one run, cannot share a number, and a later run's number is higher.
  `src/ios/release-pipeline.test.ts` runs the step for consecutive runs and re-runs and proves both.
- An attempt past 99 would reach the next run's numbers, so the step refuses it: run the workflow
  again instead.
- Every number is above 100, so above **build 1 of 0.9.0**, which was uploaded from a Mac on
  2026-11-29. `CURRENT_PROJECT_VERSION` in the project stays `1`; the archive is built with
  `CURRENT_PROJECT_VERSION=<the number>`, and the read-back refuses a signed app with any other.
- ⚠️ Upload from CI, not from a Mac. A local upload carries the project's `1`. App Store Connect
  already has that number for 0.9.0; it does not have it for 0.10.0, so do not count on a refusal.
- ⚠️ Re-run only the latest run. A re-run of an older one makes a number below the latest upload's,
  which is unique but which App Store Connect has been reported to refuse as lower than the previous
  upload ([Apple Developer Forums thread 723790](https://developer.apple.com/forums/thread/723790)).
  A refusal fails the run and uploads nothing; it never makes two builds with one number.
- The run number counts runs of this workflow file. Renaming the file starts a new workflow, whose
  run numbers start again at 1: build 101, below every build before it.

### TestFlight: testers, the review and the 90-day expiry

What happens to an uploaded build is entered in App Store Connect, under the app's **TestFlight**
tab, by the owner, not by CI. **No tester's email, Apple ID or name belongs in this repository**, in
an issue or in a pull request.

| | Internal testers | External testers |
| --- | --- | --- |
| Who | members of the App Store Connect team, each with a user account and a role | anyone, by email invitation or a public link |
| How many | up to 100 | up to 10,000 per app |
| Review | none: a processed build can be installed at once | **the first build of a version sent to external testers needs Beta App Review**; later builds of the same version may not |
| How one is added | *Users and Access*: add the person as a user; then *TestFlight* → **+** beside *Internal Testing* → a group → *Invite Testers* | *TestFlight* → **+** beside *External Testing* → a group → **+** beside *Testers* (*Email*, *Existing* or *Import*), or *Create Public Link* |

- **A build expires 90 days after it is uploaded**: TestFlight stops installing it, and testers need
  a newer one. A run of this workflow makes one.
- **Before the first external build is submitted**, App Store Connect asks for the test information:
  *What to Test*, a feedback email and review contact details. Only one build of a version can be in
  review at a time.
- **The export compliance answer** is in the built `Info.plist` (`ITSAppUsesNonExemptEncryption`,
  §12), so App Store Connect does not ask it for each build.
- An internal group created with **automatic distribution** gets each processed build without a
  step in App Store Connect.

### The order #1779 asks for

1. **Internal.** Run the workflow; when the build has processed, add it to an internal group and
   install it from the TestFlight app on the test iPad. Launch it and pair a sensor. Record the result
   on #1779; this repository is public, so the device's model and iOS version are recorded where the
   owner keeps device details, not in it. The owner's rulings on #1779 (2026-11-29): there is no iPhone, so
   the internal stage runs on the iPad alone, and the iPhone half of D-3 is met by the iOS Simulator
   until one is available.
2. **External.** Add the same build to an external group and submit it for Beta App Review. If it is
   rejected, record the reason on #1779 and file a follow-up under #15. Whether external TestFlight
   distribution is "conveying" under the AGPL is #1750's question; D-5 places counsel before the
   **App Store** release, not before TestFlight.

### What has and has not been proved

| Piece | State |
| --- | --- |
| The workflow's shape and its scripts | **Tested in the merge queue, on every change** by `src/ios/release-pipeline.test.ts`: the trigger, the runner, the pins, the permissions, no secret printed, the key's removal, nothing published; the version, key, export, removal and web-build steps executed against stub tools |
| The read-back's decisions | **Tested** in `tools/ios-ci.test.mjs`; the `codesign` read itself was run on a Mac against an ad hoc signed app carrying a HealthKit entitlement, which it refused |
| A signed `.ipa` from CI | **Done**: run 2, [46481676770](https://github.com/openzigs/onyourleft/actions/runs/46481676770) (2026-11-30), signed by Apple Distribution and passed the read-back. It was built before #1779, so its build number is `1` |
| The allow-list against a real distribution signature | **Done** by the same run: it printed `application-identifier`, `beta-reports-active`, `com.apple.developer.team-identifier` and `get-task-allow`, all in the list |
| The build number's derivation | **Tested in the merge queue, on every change** by `src/ios/release-pipeline.test.ts`: the step executed for consecutive runs, re-runs and refused inputs, and the archive and read-back given its output |
| The derived build number in a signed app | **Done**: run 3, [46546166275](https://github.com/openzigs/onyourleft/actions/runs/46546166275) (2026-12-01), read back `CFBundleVersion` 301 |
| The upload to App Store Connect | **Done**, six times. 0.9.0: build 301 by run 3 (channel `testflight`), 402 by run 4, [46902944602](https://github.com/openzigs/onyourleft/actions/runs/46902944602) (2026-12-02), and 501 by run 5, [48150910216](https://github.com/openzigs/onyourleft/actions/runs/48150910216) (2026-12-08), both `app-store`. 0.10.0, all on 2026-12-28 and `app-store`: 601 by run 6, [52204997961](https://github.com/openzigs/onyourleft/actions/runs/52204997961), 704 by run 7, [52302862068](https://github.com/openzigs/onyourleft/actions/runs/52302862068), and 804 by run 8, [52335070153](https://github.com/openzigs/onyourleft/actions/runs/52335070153). 0.9.0 was published from build 501 and 0.10.0 from build 804 (§15) |
| A CI build installed from TestFlight | ⚠️ **Not recorded.** #1779 is closed, and neither it nor this file says that a build was installed from TestFlight or passed Beta App Review |

⚠️ **The key's role is Admin, and must stay so.** Run 1 used a key with the **App Manager** role and
failed with "Cloud signing permission error", as developers report ([Apple Developer Forums thread
698117](https://developer.apple.com/forums/thread/698117); no Apple answer there). An **Admin** key
replaced it in the same three secrets on 2026-11-30 (#1778), and runs 2 to 8 have signed. The
export step turns that error into an annotation.

⚠️ **The build number.** `CURRENT_PROJECT_VERSION` is `1`, and build 1 of 0.9.0 was uploaded from a
Mac on 2026-11-29. It stays `1` for 0.10.0, 0.11.0 and 0.11.1 too: the workflow builds with a number derived from the
run instead ("The build number" above).

## 15. iOS: the App Store submission ([#1780](https://github.com/openzigs/onyourleft/issues/1780))

The listing and the review notes are [`APP_STORE.md`](APP_STORE.md), one block per App Store
Connect field, and `src/ios/app-store-listing.test.ts` holds them to Apple's limits and naming
rules, to §4's word lists, to the source link ADR 0025 D-7 requires, to `Info.plist`'s background
modes and to the controls the notes quote. Everything else here is entered by the owner in App Store
Connect.

**0.10.0 is on the App Store** since 2026-12-29, and 0.9.0 was from 2026-12-14
([listing](https://apps.apple.com/app/on-your-left-cycling/id6840628303)). #1780 holds the record of
0.9.0's submission. The two checklists below were written for that submission and are not ticked off
here; read them again for the next release. This file records no submission of 0.10.1 or 0.11.0 (§8).

### What has and has not been done

| Piece | State |
| --- | --- |
| Listing text and review notes | **Written and tested**, `APP_STORE.md`, and since 2026-12-01 naming no feature the iOS app hides. **Entered**, for 0.9.0 and for 0.10.0, whose listing shows `APP_STORE.md`'s description, read on 2026-12-29 |
| Unready features hidden on iOS | **Done** (#1780's pull request, the ruling of 2026-12-01): the side camera, the rider's own computer, and the instance with everything that needs one (`apps/web/src/shell/offered.ts`) |
| Screenshots | **Submitted** with 0.9.0, and not committed. The owner approved the Home screenshots from the iOS Simulator, at both sizes, on 2026-11-30 (#1780). The 0.10.0 listing shows 7 for iPhone and 8 for iPad, read on 2026-12-29 |
| App Privacy label | **Answered** and **entered**, Email Address too since 2026-12-31 (§13) |
| Export compliance | **Answered** (§12), and `ITSAppUsesNonExemptEncryption` is in `Info.plist` |
| DSA trader status | **Declared** by the organisation in App Store Connect on 2026-11-29, Active for the EU storefronts ([#1750](https://github.com/openzigs/onyourleft/issues/1750)) |
| Counsel on ADR 0025's permission | **Answered** 2026-11-29: fine as written, external TestFlight included (#1750, D-5) |
| Age rating | **Entered**: the listing says 9+, with *Contests* Infrequent, as the owner ruled (below) |
| A build in TestFlight | **Uploaded**, 2026-12-01: 0.9.0 build 301 ([#1779](https://github.com/openzigs/onyourleft/issues/1779)). An install from TestFlight is not recorded (§14) |
| The submission | **Made, for 0.9.0.** App Review rejected it on 2026-12-08, for guidelines 2.1(a) and 5.1.1(ii) ([#3989](https://github.com/openzigs/onyourleft/issues/3989)). It was resubmitted the same day with build 501, and published on 2026-12-14. **Made, for 0.10.0**, with build 804: approved, and released by hand on 2026-12-29 |

### What must be true before it is submitted

**The owner's ruling of 2026-12-01 on [#15](https://github.com/openzigs/onyourleft/issues/15):** the
first submission goes ahead once the [#1763](https://github.com/openzigs/onyourleft/issues/1763)
kill test and the [#3597](https://github.com/openzigs/onyourleft/pull/3597) ERG check (#1762) pass,
provided every feature not yet working on iOS is hidden there and not mentioned in the review notes.
For this submission:

- [ ] **#1763's kill test** passes on the test iPad, and is recorded on #1763.
- [ ] **The ERG check on pull request #3597** (#1762) passes on the test iPad, and is recorded there.
- [x] **Hidden on iOS, and named in no field of `APP_STORE.md`** (#1780's pull request): the side
      camera ([#1769](https://github.com/openzigs/onyourleft/issues/1769),
      [#1770](https://github.com/openzigs/onyourleft/issues/1770),
      [#1771](https://github.com/openzigs/onyourleft/issues/1771)); the picture sent to the rider's
      own computer ([#1774](https://github.com/openzigs/onyourleft/issues/1774)), because
      [#3596](https://github.com/openzigs/onyourleft/pull/3596) had not merged when it was hidden;
      and using an instance ([#1772](https://github.com/openzigs/onyourleft/issues/1772),
      [#1773](https://github.com/openzigs/onyourleft/issues/1773)), with rooms, sync, leaderboards
      and AI analysis, which runs only on an instance (ADR 0046 D-1). These six issues no longer
      block this submission; each feature comes back on iOS when its issue lands. With no instance
      the app creates no account, so the notes no longer send the reviewer to account deletion
      (5.1.1(v), #906); the notes must again the day iOS offers an instance, and
      `src/ios/app-store-listing.test.ts` fails until they do.
- [x] **[#1766](https://github.com/openzigs/onyourleft/issues/1766) and
      [#1768](https://github.com/openzigs/onyourleft/issues/1768) count as met for this
      submission** on the 2026-12-01 real-iPad run: a 10-minute realistic-world lap race with 7 bots,
      no web-content or GPU-process termination, 53 fps after 10 minutes. The write-up goes on each
      issue, and their full criteria stay open for the next release.
- [ ] **[#1767](https://github.com/openzigs/onyourleft/issues/1767)** (the 2-hour locked ride)
      follows the submission, by the ruling of 2026-12-01; it does not block it.
- The test iPad stands in for the iPhone in the device checks (#1767, #1768, #1770, #1771); the
  iPhone parts are a known gap (the ruling of 2026-12-01).

⚠️ **The review notes describe the app as it must be at submission, not as `main` is on
2026-11-30.** Two of their statements rest on issues still open when they were written, and
submitting before those land submits a false statement to App Review:

- *"The app sets a trainer's resistance or target power only while it is on screen"* (D-15) is
  [#1764](https://github.com/openzigs/onyourleft/issues/1764).
- *"While a ride the rider started is recording, the app keeps receiving … readings … when the
  screen locks"*, and that it does not use Bluetooth in the background otherwise, are
  [#1753](https://github.com/openzigs/onyourleft/issues/1753) (spike S1),
  [#1763](https://github.com/openzigs/onyourleft/issues/1763) and
  [#1767](https://github.com/openzigs/onyourleft/issues/1767) (the 2-hour locked-screen validation).

The rest of #1780's blocked-by list is the app working on iOS at all (#1762) and the build being
complete (#1757, #1758); #1766, #1768 and #1769 to #1774 are settled for this submission as the
list above says. Read the rest closed before submitting, and read the review notes again on the
TestFlight build: every path they give is pressed by the person submitting, on that build.

### What the owner enters in App Store Connect (no pull request)

- [ ] **The app record**: name and the rest of the listing from `APP_STORE.md`, primary language
      English (U.S.), bundle ID `dev.openzigs.onyourleft` (D-12), the seller the organisation
      (D-1). The SKU is any string of the owner's; it is never shown.
- [ ] **Devices**: iPhone and iPad (D-3, the ruling of 2026-11-29). The built app already says both
      (`ios-ci.mjs` §`deviceFamily`).
- [ ] **Apple silicon Mac availability: on**, by the owner's decision of 2026-11-30 (#1780's
      revision block), after the owner ran the app as *Designed for iPad* on an Apple silicon Mac:
      the trainer paired and a ride worked. An iPad app is offered there by default; leave it on
      under *Pricing and Availability*.
- [ ] **Apple Vision Pro availability: off**, by the same decision, because the app has not been
      run there and Bluetooth and the 3D world are the parts most likely to differ. An iPad app is
      offered there by default, so turn it off under *Pricing and Availability*.
- [ ] **Category**: primary **Health & Fitness**, secondary **Sports** (the owner's ruling of
      2026-11-30).
- [ ] **Price**: free, no in-app purchases.
- [ ] **Storefronts**: the EU storefronts follow #1750 (the trader declaration is Active). France
      is open (§12, "France — open"): leave France out or take the ruling first. **No alternative
      distribution and no web distribution** in the EU (D-13).
- [ ] **App Privacy**: enter §13's rows one for one. The owner checks the entered label against
      `src/ios/app-privacy.ts` and records the check on #1780. ⚠️ With the instance and the side
      camera hidden on iOS, most collected rows are not collected by this iOS build (#1780's pull
      request lists them). The rows stay as the owner confirmed them until the owner rules on
      narrowing them; over-declaring is the safe direction.
- [ ] **Age rating**: the questionnaire, answered from the draft below.
- [ ] **Screenshots**: the sets below.
- [ ] **App Review Information**: *Sign-in required* off (nothing in the app needs one); the
      notes from `APP_STORE.md`; the contact name, phone and email are the owner's and are entered
      there only, never committed.
- [ ] **The build**: the one TestFlight tested (#1779), built from a commit that has #1780's
      hiding in it. Before submitting, on that build: *More* lists no *Camera* and no *Instance*,
      Settings has no *Instance* line and no *Your words*, *Your goals* or *Your documents* card,
      a ride's page has no write-up, and the game's route picker has no *Ride with others*. Record
      it on #1780. The account check (create an account on an instance, delete it with *Delete my
      account on this instance*, and see the sign-in fail; #906, 5.1.1(v)) is for the first
      submission that offers an instance on iOS.
- [ ] **Version release**: *manually release this version*, so an approval does not publish a
      build nobody has looked at since.

### The screenshots

Read on 2026-11-30 from Apple's *Screenshot specifications*; **read it again on the day of
submission**, and name what it said in the pull request or comment that records the submission.

- **iPhone, required**: *"At least one screenshot for iPhone with Dynamic Island (medium
  display)"*: **1206 × 2622** or 1179 × 2556 portrait. The simulator that gives 1206 × 2622 is
  the iPhone 17 Pro or iPhone 17. Apple scales these for the other iPhone sizes when no set is
  given for them.
- **iPad, required for an app that runs on iPad**: *"At least one screenshot for iPad 13-inch
  display"*: **2064 × 2752** or 2048 × 2732 portrait (landscape is accepted too). The simulator is
  the iPad Pro 13-inch.
- One to ten per set, PNG or JPEG, **no alpha channel**. `xcrun simctl io <device> screenshot
  <file>.png` writes the device's full resolution.
- Every screenshot is held to §4's checklist (its last item), shows the app in use, and shows **no
  real street name or place a rider could be found by** (a ride on a drawn route through a
  built-in world, or a built-in circuit).
- ⚠️ **Since 2026-11-30 Apple lists an *iPhone Duo* set**, required from April 2027 for an app
  built with the iOS 27.1 SDK or later. Not needed for this submission; it is for the next one
  built on that SDK.

### The age rating — drafted, for the owner

Apple's questionnaire as *Age ratings values and definitions* gives it on 2026-11-30. Each answer
is a recommendation with its reason; the owner answers the form.

| Question | Recommended | Why |
| --- | --- | --- |
| Parental controls, age assurance | No | The app has neither |
| Unrestricted web access | No | Links open outside the app; there is no browser in it |
| User-generated content | **No** for this submission | Riders' names and shared routes are seen by other riders only on an instance, which the iOS app hides for now (#1780). **Yes** again for the first submission that offers an instance, with `docs/moderation.md` behind it |
| Social media | No | No feed, likes or amplification |
| Messaging and chat | No | Riders in a room cannot write to each other |
| Shared location | No | Riders in a room see a position along a route ridden indoors, never the device's location (D-10: the app reads none) |
| Advertising | No | None |
| Mature themes, sexuality, violence | None, in every row | Delivery throws parcels at doorsteps, which is no harm to anyone |
| Medical or treatment information | None | ADR 0048 D-12 and ADR 0030: the app says nothing medical |
| Health or wellness topics | **Yes** | Workouts, heart rate and a training load are exercise recommendations in Apple's sense (9+) |
| Gambling, simulated gambling, loot boxes | No / None | None |
| Contests | **Infrequent** | Lap races against bots and Delivery scores are *"sport or fitness contests"* (leaderboards are on an instance, hidden on iOS for now); *Frequent* would make the app 13+, and is the answer if the owner reads races as central |

On those answers the rating is **9+**, from *Health or wellness topics*. The owner ruled on
2026-11-30 that *Contests* is answered **Infrequent**, so the rating is 9+. The *User-generated
content* answer of **No** above is a recommendation of 2026-12-01 for the owner, not yet a ruling:
the rating is 9+ either way.

### Review times, and a rejection

Apple's two pages disagree (90% in under 24 hours, or 50% in 24 and 90% in 48): plan on the
**48-hour** figure, and on more for a first submission (forum reports from October 2026 say 10 to
14 days). Plan on at least one rejection round. The guidelines most likely to be raised are 4.2
(more than a repackaged website: native Bluetooth, background recording and the trainer game are
the answer), 2.5.4 (the background mode, answered by the review notes), 5.1.1(v) (account deletion,
#906, which applies again once iOS offers an instance) and a reviewer with no trainer (the notes' *Preview without a trainer* path).

**Every rejection reason** is recorded on #1780, word for word as App Review gave it, and gets its
own follow-up issue under #15 (`area: mobile-app`, linked as a sub-issue). The resubmission's
notes, and the comment recording it on #1780, cite those issues.
