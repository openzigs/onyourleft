# ADR 0130: Administering riders from a computer: a riders page, sign-in records, and an audit log

- **Status**: **Proposed**, 2026-12-30. D-1 records what the maintainer decided that day, and the rule
  he set for access. Everything else is the author's proposal, or a question in *Questions for the
  maintainer*. Nothing is built by this ADR, and no published word changes with it
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, for the six decisions and the access rule in D-1. **The author**
  wrote the rest
- **Issue**: [#5121](https://github.com/openzigs/onyourleft/issues/5121), under the epic
  [#5120](https://github.com/openzigs/onyourleft/issues/5120). Built by
  [#5122](https://github.com/openzigs/onyourleft/issues/5122) (sign-in records),
  [#5119](https://github.com/openzigs/onyourleft/issues/5119) (riders),
  [#5123](https://github.com/openzigs/onyourleft/issues/5123) (audit log) and
  [#5124](https://github.com/openzigs/onyourleft/issues/5124) (phone alerts)
- **Number**: **0130**. The open pull requests
  [#5113](https://github.com/openzigs/onyourleft/pull/5113) and
  [#5118](https://github.com/openzigs/onyourleft/pull/5118) claim 0128 and 0129
- **Supersedes in part, once accepted**: [ADR 0069](0069-the-instances-own-admin-pages-and-a-tls-only-admin-channel.md)
  D-1, D-2, D-5, D-8 and D-9, [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md)
  D-5.2, and [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-7. D-10 has
  the exact clauses. Each then gains one dated `## Amendments` pointer
  ([ADR 0013](0013-adr-amendments.md)); none is edited by this proposal
- **Relates to**: [ADR 0014](0014-portable-identity.md) (the device key),
  [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3, and
  [ADR 0080](0080-first-run-setup-and-owner-claim-on-the-loopback-listener.md) (the loopback listener)

This is not legal advice. No lawyer has read it.

**Words used here.** The **main listener** is the port riders' apps reach, through a proxy. The
**admin listener** is the second one, which ADR 0069 D-5 calls the loopback listener and an operator
reaches over their own private connection. The **owner** is the one athlete who holds the owner key.

**A page that names a rider** is one of these seven, with every form it posts: the four new ones,
**Riders**, **one rider**, **Sign-ins** and **Audit**, and three that exist, **Accounts**, **Rooms** and
**Log**. The pages that name no rider are Status, Backups, AI backend, Keys, Recent problems and Passkeys.

## Context

The maintainer runs the project's hosted instance and cannot see who has signed up. The admin pages
show counts, and only the riders who wait for approval by name. Under `invite` or `open` registration
nobody waits, so nobody is shown, and a rider who writes in for help cannot be looked up. There is no
record of sign-ins at all, and two logs that no page shows together.

Three facts about the code as it is today shape what follows:

- **A device signs in by key.** A session lasts 30 days. When it has lapsed the app signs a new
  challenge by itself, with `renew: true` (#4514). Between the two, no sign-in happens however much the
  rider rides, and a rider with no connection is not seen at all.
- **The privacy policy promises** that the hosted instance holds an internet address *"in memory only
  and for at most an hour"*, and that *"Reading is not logged"*. The first promise is kept here. The
  second sentence becomes untrue and has to change first.
- **Only part of the refusal on the main listener is the instance's own.** With
  `OYL_INSTANCE_REMOTE_PATH=funnel` the instance itself answers `/admin` with *not found*. On the VPS
  deployment the proxy's rule does it, and the instance is not told to. The admin pages still ask for
  a sign-in either way, but the epic asks for more: a proxy change alone must not open them.

## Decision

### D-1 — What the maintainer decided on 2026-12-30

Recorded in the epic's words:

1. The pages stay on the server and are reached over the operator's private connection. They are never
   on the public origin.
2. A **Riders** page lists every account. It never shows a ride, a place or health data. An email
   address stays hidden until *Show* is pressed, and the press is logged.
3. **Sign-in records**: time, how, kind of device and country, kept 90 days. The internet address
   itself is never stored. The privacy policy changes first.
4. The owner's own look-ups of riders are logged.
5. The log of admin actions is kept 3 years.
6. An account is not deleted from these pages. The published rule stays.

And the access rule: **nobody but an admin may ever get this information, so every API behind these
pages is locked.** The tablet app is kept for urgent things only.

### D-2 — Who is an admin, and how every route is locked

**An admin is the owner, and nobody else**, signed in to the admin pages as ADR 0069 D-1 says. A
moderator who is not the owner (the *deputy*), a rider and a suspended rider are not. A second admin
needs a new ADR.

These are requirements on every page and route this ADR adds:

1. **Only on the admin listener, on every instance.** Each new page is `loopbackOnly`, hosted or
   self-hosted. The adapter that accepted the connection says which listener it was. No header, host
   name, peer address or proxy setting can.
2. **The hosted main listener refuses every `/admin` and `/setup` path itself.** The VPS compose file
   states it as a fixed value, not as a line an `.env` file can change. If the proxy's rule were
   removed, the instance's answer would still be *not found*. A test starts the instance with the VPS
   file's own settings and calls it with no proxy in front.
3. **The data routes are not in the public route table.** The routes behind these pages live in a table
   of their own, with the same shape and the same checks, that only the admin layer can dispatch into,
   in-process. The main listener has no path that leads to them, in plaintext or sealed, and
   `openapi.json`, which is generated from the public table and is itself public, does not list them.
4. **Refused by default.** The session is checked on every request, on the server, before anything is
   read. The check is made once, where the table is dispatched, and not in each handler: a route that
   declares nothing is refused. The owner is checked again where the data is read, so that a mistake in
   one place is not enough.
5. **A session opened with a one-time code reads no page that names a rider**, new or existing, on either
   listener. It may still add a passkey, and read the pages that name no rider.
6. **Nor does a session opened with a passkey that is not confirmed.** Whoever holds a code can add a passkey
   of their own and sign in with it, and today such a passkey reads every page. So every page that names a
   rider needs a passkey that `operator admin-passkeys confirm` has confirmed on the host. That is looked
   up in the passkey's own record on every request, and not remembered from the sign-in. An unconfirmed
   passkey may still sign in, and reads what a code's session reads.
7. **The confirmed passkey must also have answered lately** (D-6). This too holds for all seven pages.

**The exact answers.** None of them carries data, a count, an account id or a hint of who was refused.

| Who asks | Where | The answer |
| --- | --- | --- |
| Anybody, with any cookie, token, method or header | the hosted main listener | exactly what the instance gives for a path that does not exist: status 404, `not_found`, the same body **and the same headers** |
| Anybody | through the hosted proxy | the proxy's own 404, one answer for every path under `/admin` |
| Nobody; a rider, a suspended rider or a deputy, with an API token or without; an ended or lapsed admin session; another instance's session | the admin listener, or a self-hosted main listener that serves admin pages, `GET` or `HEAD` | 303 to `/admin/sign-in`, with an empty body, **for a path that exists and for one that does not**. The path asked for is not repeated |
| The same | the same, any other method | one 403 page, the same for every path |
| Any signed-in session, through a tunnel, on a self-hosted instance | the four new pages | 404, as for a path that does not exist. This is decided before the two rows below |
| A one-time code's session, or a passkey not yet confirmed | a page that names a rider, on either listener | one 403 page: *"This page needs a confirmed passkey."* It is the same for every such page |
| The owner, with a confirmed passkey that last answered more than 15 minutes ago | a page that names a rider, on either listener | the page that asks for the passkey, before anything is read |

An API token is never read on `/admin`, so a rider's token is the same as no token. To the owner alone
an unknown path answers 404, because telling the owner so gives nothing away.

Two answers of today have to change for this table to hold, both measured on 2026-12-30:

- On the admin listener with no session, an existing page answers 303 and an unknown one 404, so a
  stranger can tell them apart.
- On a main listener that refuses `/admin`, the body is the same as for an unknown path, but three
  headers are missing (`access-control-allow-origin`, `cache-control`, `x-content-type-options`).

Neither gives any data away, because the page names are in this public repository. #5122, the first to
be built, corrects both.

**The test that holds it.** One test reads every admin route from the router's own tables, never from a
list written by hand. It calls each one, on each listener, as every caller in the table above, and
compares status, headers and body with the answer named there. A route with no entry fails. One of the
callers follows the way round that 6 closes, step by step: a code's session adds a passkey, signs in with it, and
is refused by all seven pages until the host confirms it. The id
sweep and the owner-scoping tests cover the new store reads.

**Limits and caching.** ADR 0069 D-4's sign-in limits stand. Added, for each session: 60 page reads and
20 searches a minute, and 20 addresses shown an hour. Past a limit the answer is 429 and nothing is
read. Every answer is `Cache-Control: no-store`.

**What never leaves.** No answer, error, log line, metric or page address carries a session token, a
code, a CSRF token or a key. A page address holds an account id, a page cursor or a filter's fixed word,
and nothing else. **A search is a `POST`**, so a name typed into it is never in an address, the browser's
history or a log.

### D-3 — What counts as a sign-in

A sign-in is **the moment the instance opens a session for a device that proved its key**, or refuses
to. One row is written for each, in the same transaction as the session.

| Kind | When it is written |
| --- | --- |
| `new_account` | the first session of a key the instance did not know: an account was made |
| `new_device` | the first session of a key added to an existing account with a link code |
| `recovered` | the first session of a key added with a recovery code or a mailed code |
| `known_device` | a rider pressed *Connect* on a device whose key the account already had |
| `renewed` | the app renewed a lapsed session by itself, with nobody pressing anything |
| `way_out` | a suspended rider opened the one-hour session that can only export or delete |
| `refused` | the device proved a key the account holds, and was refused, with one word for why: `key_revoked`, `suspended` or `registration_refused` |

- `renewed` is the app's own word (`renew: true`), so an altered app could claim either. It changes
  nothing the instance allows.
- **A failure that proves no key belongs to no account.** A bad signature, a used challenge or a closed
  registration is only counted: one number an hour for each fixed reason, with no key, name, country
  or address. Otherwise anybody could write rows against somebody else's account.
- **A flood is bounded.** At most one `refused` row an hour for each account and reason, and at most 50
  rows a day for each account. Past that, only the hourly count grows.
- Adding a device or recovering an account opens no session, and is already in the account's own change
  log. The browser session for the billing page reaches no rider data and is not recorded.
- An **admin sign-in** is already an entry in the operator log. The Sign-ins page shows it from there.

⚠️ **This is not a record of who rode each day, or of who used the app each day.** One sign-in covers up
to 30 days, a ride with no connection leaves nothing, and a renewal says only that the app was open.
The pages say *last signed in*, never *last seen* or *last active*. The instance also keeps a
`last_used_at` for each device key, which moves with every sealed request. It is close to a record of
daily use, so **these pages do not show it**. It stays where it is, in the rider's own device list.

### D-4 — The sign-in record, and the country

| Field | What it holds | Why it is needed |
| --- | --- | --- |
| account | the account id | whose sign-in it was. It is a foreign key, so erasing the account erases the rows |
| time | when, to the second | to answer "was that me?" and to clear it after 90 days |
| kind | one word from D-3, and for `refused` one word for why | a new device or a recovery is what a stolen account looks like |
| device key | which of the account's keys | to tie a sign-in to the device to revoke |
| kind of device | `android_app`, `ios_app`, `browser` or `unknown` | to tell a rider's tablet from something else |
| country | two letters, or `unknown` | the "from where" the maintainer asked for |

**Nothing else.** No internet address, whole, shortened or hashed; a hash of an address is easily
reversed by trying them all. No network or city, no browser or model name.

**Kind of device** comes from the `Origin` header the app already sends: the Android app's and the iOS
app's are fixed. `User-Agent` is not read. A caller can send any header, so it is a claim and the page
says so.

**How the country is worked out.** The instance already has the address in memory, for its rate limits.
At a sign-in it looks that address up once, in a file on its own disk, keeps the two letters, and drops
the address with the request. **The address is sent to nobody**, and is not in the record, an error, a
log line or a metric. An IPv4 address written as IPv6 is unwrapped first. A private address, one the
file does not have, one it marks `ZZ`, and any lookup with no file are all `unknown`. A lookup that
fails never fails a sign-in. The country is where the connection comes out, so a VPN shows the VPN's.

**The file** is the proposed answer to Q1:

| Choice | Licence | Verdict |
| --- | --- | --- |
| **DB-IP *IP to Country Lite*** | CC BY 4.0, with a link back to DB-IP.com on a page that shows results from it | **Proposed.** Monthly, no account, a plain CSV file |
| `sapics/ip-location-db`, its public-domain country set | PDDL 1.0, no credit asked | The fallback. One person repackages it |
| MaxMind GeoLite2 | its own agreement, with an account and a key | No: another secret on the server, and duties about deleting old copies |
| A lookup service | none | **No.** It would send each rider's address to somebody |

The December 2026 file was fetched and read: 4.5 MB packed, 31 MB as text, 711,243 rows, with no gap or
overlap, so a binary search over the row starts is enough and no new dependency is needed. 771 of its IPv6
rows do not fall on a /64, so all 128 bits have to be compared.

- **The server fetches it for itself**, once a month, from one fixed `https` address, in a job of its own
  and not in the process that answers riders. DB-IP sees the server's address and nothing about a rider.
- It is never committed or built into an image.
- **It is untrusted input.** The job bounds its size and row count, checks every row's shape and order,
  and puts the new file in place only when it is whole. Otherwise the old one stays. DB-IP publishes a
  checksum but no signature, so the worst a hostile file can do is give a wrong country.
- **The credit**, on the Sign-ins page and on any page that shows a country:
  `<a href='https://db-ip.com'>IP Geolocation by DB-IP</a>`. The privacy policy and the
  operator guide name it too.

### D-5 — How long each thing is kept, and how it is cleared

| Record | Kept | Cleared by |
| --- | --- | --- |
| Sign-in records | **90 days** from the sign-in, or until the account is erased | an hourly sweep, which also runs at start |
| Hourly counts of failures with no account | 90 days | the same sweep |
| Sessions that have ended or lapsed | until the next sweep | the same sweep |
| Operator log (admin actions and look-ups) | **3 years** from the entry | the same sweep, once a day |
| Moderation log | as today: no term (Q2) | nothing |

**The operator log is append-only today**: one SQLite trigger refuses any update and another any delete.
The update trigger stays. The delete trigger is replaced by one that still refuses to delete an entry
younger than 1,096 days, so that neither a mistake nor a page can shorten the log. (Tried on SQLite
3.51 on 2026-12-30: a new entry and one 1,095 days old were refused, one 1,097 days old was deleted.)
Each time it removes something, the sweep writes an entry of its own with the count, in the same
transaction. Rebuilding the table drops its triggers, so the migration recreates both and tests both.

This does not stop somebody who holds the server's disk. A log with an outside witness is one of the
epic's *Later* items.

**Backups.** A backup holds what the database held that day, so a cleared record stays in one until it
ages out: at most **30 days** in the backups the project keeps, and in the host's own daily backup for the
time its plan keeps it. A sign-in record is therefore gone from everything the project keeps within
120 days. A restore puts back what the snapshot had, and the sweep at start clears it again. No backup
holds an internet address, because the database never does.

### D-6 — Which pages ask for the passkey, and which reads are logged

**To read any page that names a rider** (all seven: Riders, one rider, Sign-ins, Audit, Accounts, Rooms and
Log), the session must have been opened by a passkey that is confirmed, and that passkey must have answered
within the last **15 minutes** (Q4). Past that, the page asks again before it reads anything. This holds
through a tunnel too, for the three that are served there.

**One press, one passkey check** for each of these. The check is bound to the action and the account,
single use, and good for 2 minutes, as ADR 0069 D-4 has it: *Show* an email address; suspend; lift a
suspension; end sessions. Suspending and lifting also need a written reason, which the moderation log keeps.
Ending sessions needs a reason chosen from a closed list, which the operator log keeps: `rider_asked`,
`device_lost`, `account_misused` or `other`.

**Suspend and lift a suspension** go through the moderation routes the app uses, so the rules, the notice to
the rider and the moderation log are the same. They also write the operator log, in one transaction, as an
approval does today. **End sessions** needs a new route for one account: the command on the host ends
everybody's.

**What a look-up writes.** The entry is written **before** the page is answered. If it cannot be
written, the page is not shown.

| What the owner does | The entry |
| --- | --- |
| Opens or pages through the riders list, searches it or filters it | `riders_listed`: how many were shown, and the words `searched` or `filtered`. **Never what was searched for** |
| Opens one rider | `rider_opened`: the account id |
| Shows an email address | `rider_email_shown`: the account id, never the address |
| Opens Sign-ins | `sign_ins_listed`: how many were shown, and the account id when it is one rider's |
| Opens the Accounts or Rooms page, which show names today | `accounts_listed`, `rooms_listed`: how many were shown |
| Opens Audit | `audit_opened`: once for each admin session, so that reading the log does not fill it |
| Suspends, lifts, ends sessions | `rider_suspended`, `rider_unsuspended`, `rider_sessions_ended`: the account id, and for the last how many and the word chosen for why |

**What an entry may hold**: the time, the source, the owner's account id, an action and an outcome from a
closed list, closed words and counts, and two new fields: **the account the entry is about**, and, for an
admin sign-in, **which passkey was used**, by the id the Passkeys page lists. **It never holds** a name, an
email address, a search, an internet address, a country, a written reason or any other free text. A written
reason goes in the moderation log, as today.

Not logged: pages that name no rider (Status, Backups, AI backend, Problems), and what the owner reads in the
app's Moderation and Operate screens (Q3). Reading the database file on the server leaves no entry, and
the proposed words keep saying so.

### D-7 — The pages, and every field

Every page is drawn on the server with the parts and the wording package the admin pages have. Each has
an empty state, an error state and a line saying when it was read. Lists come newest first unless sorted,
50 at a time, with the total.

**Riders**

| Field | Why it is needed |
| --- | --- |
| Display name | to recognise who wrote in. Two riders may share one |
| Account id | the one certain name for an account; the logs use it |
| State: waiting, active, suspended or refused | what can be done next |
| When it was made | to find a new account, or a burst of them |
| How it joined: invitation, approval, open, or *not kept* | to see that registration works as set. **Not kept today**: a used invitation does not say who used it. #5119 keeps one fixed word from then on, never which invitation |
| Last signed in, or *not in the last 90 days*, or *not kept here* | to tell an unused account, and to help someone who cannot sign in |
| Number of devices | an unexpected number is a sign of a stolen account |
| Open reports about it | what needs attention first |
| 18 or over confirmed | a condition of joining |

Sort by name, date made or last signed in. Search by display name or account id. Filter by state. A column
for the membership (#3517) can join later.

**One rider**: everything above, and:

| Field | Why it is needed |
| --- | --- |
| Username, where there is one | what a rider who writes in will quote |
| Email address: *Hidden*, with *Show* | to answer a rider who writes in. Hidden, so that opening the page does not reveal it. Whether it is confirmed is shown |
| Devices: the short form of the key, kind, when added, last signed in, whether revoked | to tell a rider which device to revoke. **There is no device name to show: the instance keeps none, and this does not add one** |
| Sign-ins of the last 90 days: time, kind, kind of device, country | to answer "was that me?" |
| Moderation history: the three lists below | to act fairly, and to answer an appeal |
| Storage used, in bytes | to answer for a limit |
| Each consent: which, when, which version, or withdrawn | the evidence the policy says is kept |
| What an admin has done to the account, from both logs, look-ups included | so that the page about a rider also shows how they were treated |

The moderation history, field by field:

| List | Field | Why it is needed |
| --- | --- | --- |
| **Actions taken** | when; which action; by whom (display name and account id) | what was done, and who to ask |
| | the moderator's reason, in their words | why |
| | the report it decided and the room it was in, by id, where there is one | to follow one case |
| **Reports about the rider** | report id; when it was made | to tell one from another |
| | who made it (display name and account id), or *the room itself* | to see many reports from one rider for what they are |
| | the reporter's words, up to 1,000 characters. For a room's own report, the fixed sentence below instead | what is complained of |
| | the room's id, where there is one | to see that it came from a ride together |
| | open, or when it was closed, by whom and with which outcome | what is still to be done |
| **Appeals by the rider** | appeal id; when it was made; which action it appeals, by its entry in the first list | to tell which decision is in question |
| | the rider's grounds, in their words | their side |
| | open, or upheld or reversed, and when | what is still to be done |
| | the answer the rider was given, and whether the moderator who gave it had taken the first decision | to see that the appeal was fairly heard |

**A report the room made itself is shown with no figure.** Such a report holds a power-for-weight ceiling and
how long the rider was over it, and its stored reason repeats both in words. That is about a rider's power and
weight. The page says only *"The room reported this itself: a riding figure looked implausible."* For such
a report the query reads neither the two figures nor the reason, nor how far into the ride it was. The app's
Moderation screen, where a report is decided, shows the ceiling as it does today.

**Sign-ins**

| Field | Why it is needed |
| --- | --- |
| Time; who (display name and account id, or *admin*); kind; kind of device; country | the question the page answers |
| For an admin sign-in: which passkey | to spot one the owner did not use |
| Failures with no account: a count for each hour and reason | to spot somebody trying keys |

Filter by date, kind, country, and riders or admins. No sum by rider and no chart of days, because this is not
an activity report.

**Audit**

| Field | Why it is needed |
| --- | --- |
| Time; which log it is from; who; the action; the outcome | the two logs on one page, never mixed up |
| The account it is about; the report or room id | to follow one case |
| The detail words and counts; for a moderation entry, its reason | what was done, and why |

Filter by date, who, action and outcome, and search by account id or an entry's words, all on the server. The
page has no form that changes or deletes an entry.

**Never on any of them**: a ride, a route, a place, a segment, a race result, heart rate, power, weight, a
note, a goal, a document, a write-up, a picture, a model key, a recovery code, the words a rider masks,
or a privacy zone. The queries name the columns they read.

⚠️ **One thing no query can promise: what somebody typed.** A reporter's words, an appeal's grounds, a
moderator's reason and the answer to an appeal are free text, and any of them can name a ride, a street or an
illness. They are needed to act fairly, so they are shown (Q7), under these limits:

- A reporter's words and an appeal's grounds appear only on **one rider**. A moderator's reason appears there
  and on **Audit**, and so does the answer to an appeal, because the moderation log keeps it as the reason. Riders and
  Sign-ins never show or search them, and Riders shows only a count of open reports.
- Each is marked with whose words it is, and drawn as text (D-8).
- None is copied into the operator log, an error, a metric or a phone alert.

**The test** plants a different marked value in every column that holds rider data, and reads every page
in full. It is given the list of columns each page may show, so a column nobody listed fails. It covers three
cases by name: a room's own report, whose two figures and stored reason are on no page; a rider's report and an
appeal, whose words are on **one rider** and on no other page; and a moderator's reason or answer, which is there
and on Audit, and nowhere else.

**No deletion.** Each rider's page says so, and points to the rule: a rider deletes their account in the app.

**The app does not get these pages.** Its Operate and Moderation screens stay as they are, for urgent
things. That answers #5119's question.

**Phone alerts** (#5124) are fixed sentences or counts, never a name, an id, text, an address or a link.
Because of that they are not a way round this section.

### D-8 — Threats considered

| Threat | What stops it, and what is left |
| --- | --- |
| **A stolen admin cookie** | It cannot change anything or show an email address, as each needs the passkey again. It can read riders for as long as the last passkey check is fresh, 15 minutes at most, or for as long as the owner keeps renewing it, and never past the session's own 2 hours. Each read is logged and limited. **What is left is that window** |
| **Another program on the operator's computer** | A browser sends a `localhost` cookie to every port there, so another local web server the owner visits gets the cookie (ADR 0069 D-3). #5122 has to try a host name of the pages' own under `localhost`, which ends that, before the first of these pages is built, and to adopt it if passkeys work there in the browsers named in the operator guide. If they do not, the guide tells the operator to use a browser profile for these pages alone. A program that controls the browser itself can do what the owner can, and nothing here stops it |
| **Another person at the operator's computer** | 15 minutes without use ends the session, and the passkey asks for a fingerprint or a PIN. *Sign out* is on every page. The guide says to close the private connection when finished |
| **A hostile display name, reason or report text** | Text is always drawn as text: escaped by one function on the way out, never placed in a script, a style or a link's address. Control characters and characters that reverse the reading direction are shown as marks, so a name cannot disguise itself or its neighbour. The policy header forbids inline script. A test puts such text in every field |
| **A misconfigured or altered proxy, on the hosted instance** | The main listener refuses by itself (D-2). The admin listener reads a connection only from the host's own end of the network (`OYL_INSTANCE_ADMIN_LOOPBACK_PEERS`), and closes one from the proxy or any other container unread |
| **An altered tunnel, on a self-hosted instance** | The main listener has none of the four new pages. The admin listener refuses the tunnel's own address, which closes the direct path. ⚠️ **On Docker Desktop that is not enough.** Measured on 2026-11-15: through `host.docker.internal` the tunnel's container arrives from Docker's own gateway, exactly as the operator's browser does, and the listener cannot tell them apart. Linux Docker Engine was not measured. The `Host` check does not stop it either, as whoever alters the tunnel can send `localhost`. **So there the sign-in is the lock.** The operator's cookie for `localhost` is never sent to the tunnel's address. A passkey made for `localhost` does not answer on another site. A code typed into a page the tunnel altered could be used to add a passkey of the attacker's own, but that reads no page that names a rider until the operator confirms it on the host (D-2.6). **What is left** is an operator who confirms a passkey that is not theirs, so the guide says to compare its id and time first. Whether to accept this is Q8 |
| **A deputy** | Not an admin. Has no page, no route and no different answer |
| **A malicious page the owner visits** | ADR 0069 D-4's three checks on every change: the form's own token, the exact origin, and the browser's own note of where a request came from. A look-up is a `GET`, but another site cannot read the answer, and the strict cookie is not sent for it. A page on another `localhost` port counts as the same site, so it could cause a look-up, which is logged, and still not read it. The host name in the second row ends that too |
| **A copied backup** | It holds what the database holds: names, email addresses, 90 days of sign-ins, the logs, and the rides. The copy off the server is encrypted. A snapshot on the server's own disk is not. No session or code can be used from it, as only hashes are stored, and there is no address in it. This is a reason to keep sign-in records short, and it is a breach like any other (`docs/hosted/breach-notification.md`) |
| **The owner looking without a reason** | Look-ups are logged and the rider's page shows them. The owner holds the server, so this is a record and not a lock |

### D-9 — What a self-hosted instance gets

- **The same pages**, on the admin listener only, with the same locks, and on Docker Desktop with the
  exposure in D-8 and the answer to Q8. An operator who reaches the admin
  pages through a tunnel keeps today's pages there, and gets the new ones on the server machine. Through the tunnel the Log page
  shows each entry without the account or the passkey it names, because a company in between can read it.
- **Sign-in records are off until the operator turns them on**, and so is the country file: with records
  off nothing is fetched. The setting's text says what will be kept, and that the operator should tell
  their riders. Turned off again, records already kept still clear at 90 days.
- With records off, the pages say *not kept here*, not *never*.
- Look-ups are logged and the operator log is cleared at 3 years on every instance. A self-hoster who
  wants to keep the log longer has their backups.

**On the hosted instance nothing here is switched on before the changed policy is published.** The go/no-go
list in `docs/self-hosting/vps-runbooks.md` gains a line for it.

### D-10 — What this changes in earlier ADRs, exactly

| Clause | What it says | What this ADR changes |
| --- | --- | --- |
| ADR 0069 **D-1** | a code session may *"read every page, and enrol one passkey"* | it reads only the pages that name no rider (D-2.5) |
| ADR 0069, the answer to **Q-C**, and its amendment of 2026-11-15 | *"A passkey enrolled through the tunnel can read but not change until"* the host confirms it, and one enrolled on the loopback listener is now held to the same | until then it reads only the pages that name no rider, on either listener (D-2.6) |
| ADR 0069 **D-2**, and its amendment on `cursor` | nothing of the browser's query is passed on, but for one checked `cursor` | each filter and each search field is a named value, checked for shape one by one. A search comes in a form's body |
| ADR 0069 **D-5**, and its amendment on ADR 0080 | the loopback listener allows *"exactly one thing"* the tunnel does not, and the first-run setup | it also serves the four new pages, and they are served nowhere else |
| ADR 0069's amendment of **2026-11-15**, point (2) | the tunnel's container can reach the loopback listener on Docker Desktop. The maintainer accepted that while the listener gave nothing the tunnel did not, but for the instance card and, later, the first-run setup and the emergency kit | the listener now gives riders' data the tunnel does not, so that acceptance does not cover it. Q8 asks again |
| ADR 0069 **D-8** | *"No detail names an athlete, a passkey's id, a code or an address."* | an entry may name the account it is about, and an admin sign-in the passkey. Both are fields of their own, so the *detail* still names neither. A code or an address is still never there. Some reads are now logged |
| ADR 0069 **D-9** | *"The admin layer reaches exactly three moderation routes"*; *"the four the Moderation screen shows, and nothing more"*; *"No email, no address, no device, no ride, no other field of the athlete row"*; *"the one place the admin pages show other riders' personal data"* | the admin layer also reaches suspending, lifting a suspension, reports, appeals and the moderation log. Riders shows the fields in D-7. **Still no ride and no internet address.** The Accounts page keeps its four fields |
| ADR 0105 **D-5.2** | reading only *"to run the service they asked for, to answer their own request, or under a legal duty"*; *"each action in the operator log"* | the reasons stand. *Action* now includes looking a rider up, and the entries are kept 3 years |
| ADR 0105, amendment of 2026-12-04, **point 7** | the address is held in memory only; anything that would make that false *"needs a privacy-policy change first"* | **it stays true.** The address gains one more use while in memory. The policy changes first all the same, because a country is kept |
| ADR 0047 **D-7** | the suspend routes, the moderator reads, the device list and the recovery address travel sealed, and *"a payload in phase 1 has no plaintext route at all"* | every such route stays sealed-only for an app. The admin listener shows the same facts through its own routes, over the operator's private connection, with no company in between |

Everything else in the three stands. So do ADR 0069 D-4 (web security), D-6 and D-7 (how the pages are
built), and ADR 0105 D-5.3 (no coordinate in any log).

### D-11 — Published words that have to change, proposed

**None is changed by this ADR's pull request.** The maintainer reads these first (Q6). They are published
before anything here is switched on for the hosted instance, with the *Last updated* date moved.

**`docs/privacy-policy.md`**

1. *The short version*. Now:
   > We read it only to run the service you asked for, to answer your own request, or where the law requires it.

   Proposed, added after it:
   > The server also keeps a record of each sign-in for 90 days: when, how, the kind of device and the country, and never your internet address.

2. *Your internet address, and your device or browser type*. Now:
   > The project's hosted instance holds your address the same way, in memory only and for at most an hour, and its server writes no access log;

   Proposed:
   > The project's hosted instance holds your address the same way, in memory only and for at most an hour, and its server writes no access log. When you sign in, it also uses the address once, on the server itself, to work out which country it is in. It keeps the country and not the address, and sends the address to nobody;

3. A new row in the same table:
   > | A record of each sign-in, on the project's hosted instance | when this device signed in, how (a new account, a new device, an account recovered, the app renewing its sign-in by itself, or refused), which of your devices, whether it was the Android app, the iOS app or a browser, and the country your internet address was in. Never the address. It is not a record of when you ride or use the app: one sign-in lasts up to 30 days. We use it to spot an account somebody else is using and to help you when you ask. It is in your account export. The country comes from a file on the server, [IP Geolocation by DB-IP](https://db-ip.com). Anybody else's instance keeps no such record unless its operator turns it on | when this device signs in, and about once every 30 days after that when the app renews it | it is cleared after 90 days, and erased with your account: press *Delete my account on this instance* |

4. *What we do with that access*. Now:
   > A moderation decision, such as a suspension, is written to the server's moderation log and not to the operator log, except a registration decision made from the admin pages, which is written to both logs. **Reading is not logged**, and the owner, who signs in to the server itself, can also read its database and backup files directly, which leaves no entry anywhere.

   Proposed:
   > A moderation decision, such as a suspension, is written to the server's moderation log, and one made from the admin pages to both logs. The admin pages show the owner each account: its name, username and id, when and how it joined, its devices and sign-ins, its email address if the owner presses *Show*, its consents, how much it stores, and the reports, appeals and decisions about it, in the words they were written in. They never show a ride, a place or anything about your health, except where somebody wrote about one in a report, an appeal or a decision. **Looking up a rider there is logged**, with your account id, before the page is shown. Reading in the app's Moderation and Operate screens is not logged, and the owner, who signs in to the server itself, can also read its database and backup files directly, which leaves no entry anywhere.

5. *The companies that run it for us*, the ntfy row. Now:
   > carries the server's alerts to the owner's phone, including one at every sign-in to the server itself

   Proposed:
   > carries the server's alerts to the owner's phone, including one at every sign-in to the server itself or to its admin pages, and one when a report comes in, with nothing about who or what

6. *How long it keeps things*, added after *"Your email address, until you clear it or delete your account."*:
   > The record of each sign-in, for 90 days. The operator log, for 3 years: it can hold your account id, where the owner looked your account up or changed something about it, but never your name or your email address.

7. *Erasing your account from the app*. Now:
   > It keeps its moderation log, the record of what its moderators did and to whom, and,

   Proposed:
   > It keeps its moderation log, the record of what its moderators did and to whom; its operator log, which can hold your account id for up to 3 years and never your name; and,

8. *The App Store's privacy label*. Now:
   > Coarse Location is that internet address.

   Proposed:
   > Coarse Location is that internet address, and the country the project's hosted instance keeps for 90 days when you sign in.

These stay true and stay as they are: *"holds it in memory only, for at most an hour"* for the project's own
instance, the paragraph on *no error tracker*, and *"The app contains no analytics, no telemetry, no crash
reporting and no session recording."* The app sends nothing new.

**`docs/hosted/consumer-health-data.md`**

9. *Why we collect it, and how we use it*. Now:
   > **Reading is not logged**, and the owner, who signs in to the server itself, can also read its database and backup files directly, which leaves no entry anywhere.

   Proposed:
   > The server's admin pages show none of your consumer health data, except where somebody wrote about it in a report, an appeal or a decision. Looking up a rider's account there is logged. The owner, who signs in to the server itself, can also read its database and backup files directly, which leaves no entry anywhere.

   The sentence before it, *"A moderation decision, such as a suspension, is written to…"*, changes as in 4.

The consent's own words (version 2026-12-08) do not change. A sign-in record is not collected as health
data: it says nothing of a ride, and a country is not a precise location. That is the project's reading of
the Act and not legal advice.

**`docs/hosted/terms-of-service.md`**

10. *8. Your data*, added to the first point:
    > Its owner can look up your account: your name, email address, devices, sign-ins and any reports, but not your rides. The privacy policy lists what is shown.

    This is a change to the terms, so riders are told as section 10 of them says.

**`docs/delete-your-account.md`**

11. Under *Kept*, a new point:
    > **The instance's operator log**, which can hold your account id where the operator looked your account up or changed something about it. It never holds your name or your email address, and each entry is cleared after 3 years.

**`docs/hosted/processing-agreements.md`**: a sentence under the table:

12. > **DB-IP is not a processor.** The server downloads its country file once a month and looks addresses up itself. DB-IP receives nothing about a rider.

**`docs/operating-an-instance.md`**, the operator guide

| | Now | Proposed |
| --- | --- | --- |
| 13 | *"are logged; reads are not."* | *"are logged. Reads are not, except looking up riders on the admin pages (Riders, Sign-ins, Accounts, Rooms and Audit)."* |
| 14 | *"two SQLite triggers refuse any `UPDATE` or `DELETE`"* | *"two SQLite triggers refuse any `UPDATE`, and any `DELETE` of an entry younger than 3 years. The instance clears older ones each day and logs how many"* |
| 15 | *"The privacy policy says no address is written to a log, so a line that writes one is a defect, not a convenience."* | the same, and *"Sign-in records keep a country and never the address it was worked out from."* |
| 16 | *"Suspensions and invitations stay on the app's Moderation screen"* | *"Invitations stay on the app's Moderation screen. A suspension can be made there or, on the server machine, from Riders"* |
| 17 | *"A session opened with a code can read every page and **add one passkey**, and nothing else"* | *"A session opened with a code can **add one passkey** and read the pages that name no rider, and nothing else"* |
| 17a | *"**A passkey added through the tunnel reads, and changes nothing, until you confirm it on the server machine**"* | *"**Until you confirm it on the server machine, a passkey added on either listener reads only the pages that name no rider, and changes nothing**"* |
| 18 | *"every page still reads with a one-time code, and no change can be made."* | *"the pages that name no rider still read with a one-time code. Riders, Sign-ins, Audit, Accounts, Rooms and Log need a confirmed passkey, and no change can be made."* |
| 19 | *"No entry names a code, a session, an address or a passkey."* | *"No entry names a code, a session or an address. A sign-in names the passkey used, and a look-up or a change names the account id it is about."* |
| 20 | *"a code session here can read every page and add one passkey, and nothing else."* | *"a code session here can add one passkey and read the pages that name no rider, and nothing else."* |
| 21 | *"Until the owner rules on it, **this listener grants nothing the tunnel does not**."* | if Q8 is accepted: *"An edge that did so would still have to sign in. **Riders, Sign-ins and Audit are on this listener and not on the tunnel, so here the sign-in is what protects them**: they open only for a passkey made for `localhost` and confirmed on the host. Before you confirm a passkey, check that its id and the time it was added are those of the one you just added."* The measurement before it stays as it is. If Q8 is not accepted: *"Riders, Sign-ins and Audit are not served on Docker Desktop, because of this."* |

22. And a new section, *Riders, sign-ins and the audit log*: what each page shows; the two settings (sign-in
    records, and the country file with its credit), both off; that an operator who turns records on should tell
    their riders, with words they may copy; what is logged and for how long; and how to work safely: a browser
    profile for these pages alone, *Sign out*, and closing the private connection.

**`docs/self-hosting/vps-runbooks.md`**: a row for the monthly file in section 3's table of what the server
sends out, and the line in section 4 that D-9 names. **`docs/moderation.md`** and **`docs/self-hosting/vps.md`** gain
a sentence each: that a suspension may come from the admin pages, and which alerts are sent.

**Google Play's Data safety form** (`apps/mobile/src/android/data-safety.ts`)

| | Row | Now | Proposed |
| --- | --- | --- | --- |
| 23 | Location — approximate location | collected, not shared, optional; *App functionality* | the same, and the purpose *Fraud prevention, security, and compliance*. The reason gains: *"The project's hosted instance works out the country from the address when the rider signs in, keeps the country with the account for 90 days, and never the address"* |
| 24 | Personal info — User IDs | *App functionality*, *Account management* | the same, and *Fraud prevention, security, and compliance*. The reason gains: *"The project's hosted instance keeps when and how each device signed in, for 90 days"* |
| 25 | App activity | not collected | Q5 |

**Apple's App Privacy label** (`apps/mobile/src/ios/app-privacy.ts`)

| | Row | Now | Proposed |
| --- | --- | --- | --- |
| 26 | Coarse Location | collected, linked to you, *App Functionality* | no change to the answer: Apple counts security under *App Functionality*. The reason gains the sentence in 23 |
| 27 | User ID | collected, linked to you, *App Functionality* | no change to the answer. The reason gains the sentence in 24 |
| 28 | Product Interaction, and Other Usage Data | not collected | Q5 |

The forms are filed again with the app version that follows, and not later than the day records are
switched on, because the answers are about the service as well as the app.

## Questions for the maintainer

- **Q1 — The country file.** *Recommended*: DB-IP's, with its credit line. The other needs no credit but
  depends on one person.
- **Q2 — The moderation log.** Decision 5 keeps *admin actions* 3 years. The moderation log has no term, and
  the policy names none. *Recommended*: leave it as it is here, and decide its term with reports and
  appeals. It is the evidence a suspended rider's appeal rests on. The Audit page says which log an entry is from,
  so the difference can be seen.
- **Q3 — Reading in the app.** *Recommended*: do not log it. The app's screens show open reports and riders who
  wait, and the proposed words say that reading there is not logged.
- **Q4 — How often the passkey is asked for.** *Recommended*: 15 minutes for reading, and every time for an email
  address or a change. Shorter is safer against a stolen cookie and more tiring.
- **Q5 — Is a sign-in *activity* for the stores?** Google has *Other actions* and Apple *Other Usage Data*, and
  neither names a sign-in. *Recommended*: declare it in both, as collected, linked to the account and
  for security, because declaring too much is the smaller mistake. The policy's list of Apple's types
  then gains *Other Usage Data*.
- **Q6 — The words in D-11.** Read them, and say which to change.
- **Q7 — Words typed in reports and appeals.** Decision 2 says the Riders page never shows a ride, a place or
  health data. No query fetches any, but a reporter or a rider can write about one. *Recommended*: show
  their words on one rider's page, within D-7's limits, and say so in the policy as items 4 and 9 do. The other
  way is to leave the words to the app's Moderation screen, and show here only that a report or an appeal
  exists. Decision 2 then holds with no exception, and a case cannot be judged from the computer.
- **Q8 — Docker Desktop.** On a self-hosted instance there, a tunnel that somebody altered can connect to
  the admin listener, and the sign-in is then what stops it (D-8). *Recommended*: accept it, for these
  reasons: it would need a passkey the operator confirmed on the host, the hosted instance is not affected, and the
  guide says it. The other way is to serve the four new pages only where the operator has set
  `OYL_INSTANCE_ADMIN_LOOPBACK_PEERS`, as the hosted instance does, with a guide that says not to set it on
  Docker Desktop, because there the tunnel and the operator's browser arrive from one address. **If this ADR
  is accepted with Q8 unanswered, the second is what is built.**

## Consequences

- The owner can find a rider, help them and act, from a computer. The app keeps the urgent things.
- The hosted instance knows something about riders it did not: roughly monthly, which country each
  device signs in from. That is why it is short-lived, in the rider's own export and in the policy first.
- Every look-up leaves an entry, and an entry holds an account id that outlives the account by up to
  3 years. The words say so.
- The owner is asked for the passkey more often, and on Accounts, Rooms and Log too. Those three no longer
  open with a code, with a passkey the host has not confirmed, or with the page's script blocked.
- An operator who uses only the tunnel has to go to the server machine for these pages.
- One new monthly download, on instances that turn records on.
- #5122 is built first. It carries the locks in D-2 and the test over every route, and the other three
  use them. Each is reviewed for security on its own before it merges.

**What would make this wrong**

- One of the four new pages answering on a main listener, for anybody.
- Any page that names a rider opening for a code, or for a passkey the host has not confirmed.
- An internet address found in the database, a log or a backup.
- The records used to say who is active, or shown as a chart by rider.
- A second person needing the pages: D-2 has one admin.
- DB-IP changing its licence or asking for an account. The file is then replaced or dropped, and the
  country is `unknown`.
