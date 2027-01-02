# ADR 0130: Administering riders from a computer: a riders page, sign-in records, and an audit log

- **Status**: **Accepted**, 2026-12-30, by the maintainer, **but for the published words in D-11**. What was
  accepted, what is open and what waits for it is under *What was accepted*. Nothing is built by this ADR, and
  no published word changes with it
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, for the six decisions and the access rule in D-1, and for the answers to Q2
  to Q5, Q7 and Q8, each as recommended. The answers were given in conversation, so they are recorded here in
  the author's words. **The author** wrote the rest, which was accepted with them
- **Issue**: [#5121](https://github.com/openzigs/onyourleft/issues/5121), under the epic
  [#5120](https://github.com/openzigs/onyourleft/issues/5120). Built by
  [#5122](https://github.com/openzigs/onyourleft/issues/5122) (sign-in records),
  [#5119](https://github.com/openzigs/onyourleft/issues/5119) (riders),
  [#5123](https://github.com/openzigs/onyourleft/issues/5123) (audit log) and
  [#5124](https://github.com/openzigs/onyourleft/issues/5124) (phone alerts)
- **Number**: **0130**, the next free one after ADR 0129
- **Supersedes in part**: [ADR
  0069](0069-the-instances-own-admin-pages-and-a-tls-only-admin-channel.md) D-1, D-2, D-4, D-5, D-8 and D-9,
  [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) D-5.2, [ADR
  0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-7, and [ADR
  0080](0080-first-run-setup-and-owner-claim-on-the-loopback-listener.md) D-1 and D-7. D-10 has the exact clauses.
  Each has gained one dated `## Amendments` pointer ([ADR 0013](0013-adr-amendments.md)), and no other word of
  it is changed
- **Relates to**: [ADR 0014](0014-portable-identity.md) (the device key),
  [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3, and
  [ADR 0080](0080-first-run-setup-and-owner-claim-on-the-loopback-listener.md) (the loopback listener)

This is not legal advice. No lawyer has read it.

**Words used here.** The **main listener** is the port riders' apps reach, through a proxy. The
**admin listener** is the second one, which ADR 0069 D-5 calls the loopback listener and an operator
reaches over their own private connection. The **owner** is the one athlete who holds the owner key.

**A page that names a rider** is one of these seven, with every form it posts: the four new ones,
**Riders**, **one rider**, **Sign-ins** and **Audit**, and three that exist, **Accounts**, **Rooms** and
**Log**. (Log shows no rider's name or id. It is one of the seven because it shows when riders were looked
up.) Accounts, Rooms and Log are the three of these a tunnel may still serve. The pages that name no rider
are Status, Backups, AI backend, Keys, Recent problems and Passkeys.

## What was accepted, and what is still open

**Accepted by the maintainer on 2026-12-30:**

- the six decisions and the access rule in D-1, and the plan built on them in D-2 to D-10;
- **the moderation log keeps no end date for now** (Q2). Its term is decided with reports and appeals;
- **reading in the app is not logged** (Q3). Look-ups on the admin pages are;
- **the passkey is asked for every 15 minutes** to read, and every time for an email address or a change (Q4);
- **a sign-in is declared as activity** in both stores' forms (Q5);
- **the words typed in reports, appeals and decisions are shown** to the owner, within D-7's limits (Q7).
  ⚠️ **This is the one exception to decision 2**: somebody may have written about a ride, a place or health,
  and no query can tell;
- **the exposure on Docker Desktop is accepted** (Q8), and the operator guide is to say what it is (item 21).

**Still open: the published words in D-11 (Q6).** The maintainer has the list and has not answered. Until they
do:

- nothing in D-11 is published: not the policy, the health-data page, the terms, the guides or the store
  forms;
- **nothing here that has a setting is switched on for the hosted instance**. D-9 lists what starts with the
  build;
- the code can be built, reviewed and merged. The four new pages, their routes, their actions and the look-up
  entries have one setting of their own, `OYL_INSTANCE_ADMIN_RIDER_PAGES`, off unless set (D-2.10). The VPS
  compose file states it `off` as a fixed value, not a line an `.env` file can change, until the words are
  published. Turning it on there is a reviewed change to that file.

The answers to Q5, Q7 and Q8 decide what the words have to say. They do not approve the words.

**Added after the answers were given**, and not part of them. No approval is claimed for these:

- the setting in D-2.10. The maintainer was told of it the same day;
- the proxy's own 404, which may differ from another missing address (D-2's table), and the rows on ADR 0080 in
  D-10. Both are technical decisions of the project.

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

These are requirements on every page and route this ADR adds, and 2 and 4 to 9 on the pages that exist too.
Those do not depend on the setting in 10:

1. **Only on the admin listener, on every instance.** Each new page is `loopbackOnly`, hosted or
   self-hosted. The adapter that accepted the connection says which listener it was. No header, host
   name, peer address or proxy setting can.
2. **The hosted main listener refuses every `/admin` and `/setup` path itself.** The VPS compose file states
   it as a fixed value, not as a line an `.env` file can change. If the proxy's rule were removed, the
   instance's answer would still be *not found*. **The refusal is made where a missing route is answered, not
   in front of it**, so the status, headers and body are those the same request gets for a path that does not
   exist: the page for a browser, `not_found` as JSON for anything else, `HEAD` included. A test starts the
   instance with the VPS file's own settings and no proxy in front, and compares each such path with a made-up
   one, once as a browser and once as an app.
3. **The data routes are not in the public route table.** The routes behind these pages live in a table
   of their own, with the same shape and the same checks, that only the admin layer can dispatch into,
   in-process. That dispatch is told which listener the request came in on, and refuses anything but the
   admin listener, a request with no listener named included. The main listener has no path that leads to
   them, in plaintext or sealed, and `openapi.json`, which is generated from the public table and is
   itself public, does not list them.
4. **Refused by default.** The session is checked on every request, on the server, before anything is
   read. The check is made once, where the table is dispatched, and not in each handler. The owner is
   checked again where the data is read, so that a mistake in one place is not enough. **Six routes, and no
   others, are answered with no session**:

   | Route | Why |
   | --- | --- |
   | `GET /admin/sign-in` | the sign-in page |
   | `POST /admin/sign-in` | a one-time code |
   | `POST /admin/sign-in/passkey-options` | the challenge a passkey signs |
   | `POST /admin/sign-in/passkey` | the passkey's answer |
   | `GET /admin/admin.css` | the stylesheet |
   | `GET /admin/passkey.js` | the script for the passkey |

   They are a list of methods and paths written in the dispatcher, and written again in the test. **No
   property a route declares about itself can put it on the list**, so a new route is refused until
   somebody changes both.
5. **A session opened with a one-time code reads no page that names a rider**, new or existing, on either
   listener. It may still add a passkey, and read the pages that name no rider.
6. **Nor does a session opened with a passkey that is not confirmed.** Such a session reads what a code's
   session reads, and no more. Every page that names a rider needs a passkey that
   `operator admin-passkeys confirm` has confirmed on the host. That is looked up in the passkey's own
   record on every request, and not remembered from the sign-in.
7. **The confirmed passkey must also have answered lately, in this session** (D-6). This too holds for all
   seven pages.
8. **No signed-in page is opened from another site.** A signed-in `GET`, of a page that names a rider or of
   any other, is answered only when the browser's `Sec-Fetch-Site` header says `same-origin` or `none`.
   Otherwise it is refused before anything is read, logged or counted against a limit, and the session's
   idle clock is not restarted. The six routes are not asked.
9. **The admin listener has a host name of its own**, `<name>.localhost`, different on every instance (below).
10. **The new parts have a switch, `OYL_INSTANCE_ADMIN_RIDER_PAGES`.** It covers the four new pages, their
    data routes, their actions, every look-up entry in D-6, those for Accounts and Rooms included, and the
    phone alerts at 200, 1,000 and 5,000 riders (D-7). Only `on` turns it on. Any other value is off: unset,
    empty, unknown or unreadable. An unknown word also stops the instance at start and is named there, as for
    the other on/off settings. **Off, each page, route and action answers as a path this listener does not
    have, and nothing is read, logged or sent.** It adds to `OYL_INSTANCE_ADMIN_PAGES` and never stands in for
    it: with the admin pages off, there is none of this. #5122 builds the switch before any page it covers.

**How 8 works in practice.** Measured on 2026-12-30 with a throwaway page in Chromium 160, Firefox 162 and
WebKit 27.2 (Playwright's builds), on `localhost` and on a name under it:

| How the page is opened | The header | Answered |
| --- | --- | --- |
| A typed address, or one opened from a bookmark, which a browser sends the same way | `none` | yes |
| A link or a form on the admin pages, and a reload of what it opened | `same-origin` | yes |
| The redirect after a sign-in or a passkey check | `same-origin`, as the form that caused it | yes |
| A redirect from a typed address | `none` | yes |
| A link in another program on this computer, a mail program for one. Not measured: it is what the browsers' rule says | `none`, as for a typed address | yes |
| A link or a script on any other site, another port of this computer included | `same-site` or `cross-site` | no |
| No header at all: a browser too old to send it, or a program that is not a browser | absent | no |

The refusal is one 403 page with a link to Status, so an owner who followed a link from a mail presses once
more. **`none` is not proof that the owner typed the address.** A link opened from another program, or an
address that redirects to a page here, looks the same, so such a link can cause a look-up. It is logged as
the owner's, and nobody but the owner sees the page. The server cannot tell it from a typed address, but it
can tell both from a press on the pages themselves, so an entry for a look-up that came with `none` carries
the word `outside` (D-6). A program can write any header it likes, so this check is about other *pages*. The
session and the passkey are what stop a program.

**The host name (9).** A browser sends a `localhost` cookie to every port of the computer, so on that name
another local server, or a second instance forwarded to the same computer, is sent it. So the admin pages on
the admin listener move to `http://<name>.localhost:<port>`. The name is `oyl-` and eight random letters and
digits, made once, kept in the instance's database, and printed by `operator admin-code` with the address to
open. It is not a secret, and never the instance's display name.

- **A cookie of one name goes to no other.** In all three browsers another server, on `localhost`, on
  `127.0.0.1` or on a second name under `localhost`, was sent nothing. (WebKit did send the cookie to the
  admin page when a page on `localhost` opened it, strict or not. Rule 8 refuses that request.)
- **A passkey works with the name.** In Chromium one was made and used with the name as its RP ID. Firefox
  accepted the name; its test build has no passkey to finish with. WebKit's cannot say either way. **#5122
  tries a real passkey in Safari, Firefox and Edge**, and the operator guide names only the browsers in
  which it worked. There is no fallback to `localhost`.
- **A passkey already made for `localhost` does not work there.** Chromium and Firefox both refuse the RP ID
  `localhost` on a name under it. It stays on the Passkeys page, marked as made for another address, until it is
  revoked. The owner mints one code, adds a passkey at the new address and confirms it on the host, once.
- `localhost:<port>/admin` answers 421 with the new address. The first-run setup stays on `localhost`,
  because it runs before there is an owner and shows no rider. **Its passkey step gives the owner the new
  address itself**, not `localhost`, so a new owner does not meet the 421 page.
- **The server holds to the name too**, and does not leave it to the browser. Each passkey's record has the
  name it was made for. One made for another name is not offered at sign-in, at a read check or for a
  change, and is refused if it answers.
- **A new name comes only from a command on the host**, never from a page or a setting. It ends every
  session on the admin listener, and the passkeys made for the old name stop working. An instance restored
  from another's backup has the same name until its operator runs it.
- **A cookie set for the parent, `localhost`, can reach the name in WebKit**: another local server set one
  there, and it was sent to the admin pages. Chromium and Firefox did not send it. It cannot carry a session
  it does not know, but it could stand in front of the real one. So a request that carries the admin
  cookie's name twice has no session, and a test sets such a cookie and finds the sign-in page and no data.
- **#5122's trial in Safari, Firefox and Edge also records**, on each system it is tried on, that the name
  opens at all and that `Sec-Fetch-Site` is sent for it. Without that header no signed-in page opens (8).

**The order of the checks.** The first that fails gives the answer, and nothing after it runs:

1. **The listener's own refusal**: a main listener that serves no admin pages stops here, with a
   missing route's answer.
2. **`Host`**, before any cookie is read.
3. **The settings the pages need** (503). With no origin set there is no `Host` to compare, so this comes
   before 2.
4. **The session**, unless the route is one of the six.
5. **The listener again, the path and the method**: whether this listener has such a page.
6. **Where the request came from**: for a `POST`, its size, its `Origin`, `Sec-Fetch-Site` and the form's
   token; for a `GET`, `Sec-Fetch-Site`.
7. **A code's session, or a passkey not confirmed.**
8. **Freshness**: whether that passkey answered in this session in the last 15 minutes.
9. **The limit.**

Then the log entry is written, and only then is anything about a rider read.

**The exact answers.** None of them carries a rider's data, a count, an account id or a hint of who was refused.

| Who asks | Where | The answer |
| --- | --- | --- |
| Anybody, with any cookie, token, method or header | the hosted main listener, and a self-hosted one behind a funnel (`OYL_INSTANCE_REMOTE_PATH=funnel`) | exactly what the instance gives the same request for a path that does not exist: status 404, the same body **and the same headers**. That is the page for a browser on the hosted instance (#5114), and `not_found` as JSON otherwise, `HEAD` included |
| Anybody | through the hosted proxy | the proxy's own empty 404, one answer for every path under `/admin`. **It differs from the answer for another missing address, and that is accepted**, as a technical decision of 2026-12-30. It shows only that the proxy has a rule, which the public `Caddyfile` already shows, and it is the same for every path under it. Keeping the proxy's own refusal is worth more than making the two look alike |
| Anybody, with a `Host` that is not this listener's | a listener that serves admin pages | 421: one page with the right address, the same for every path. No cookie is read |
| Anybody, while the pages lack a setting they need | the same | 503: one page, the same for every path but the stylesheet and the script. It may name the setting, never its value. With no origin set there is no `Host` to compare, so this comes first |
| Nobody; a rider, a suspended rider or a deputy, with an API token or without; an ended or lapsed admin session, one whose passkey has been revoked included; the other listener's cookie; another instance's session; a request that carries the admin cookie's name twice | the admin listener, or a self-hosted main listener that serves admin pages, `GET` or `HEAD` of anything but the six | 303 to `/admin/sign-in`, with an empty body, **for a path that exists and for one that does not**. The path asked for is not repeated |
| The same | the same, any other method, of any size | one 403 page with a link to the sign-in, the same for every path |
| Any signed-in session | a path this listener does not have. Through a tunnel that includes the four new pages, and with `OYL_INSTANCE_ADMIN_RIDER_PAGES` off it includes them on every listener, with their forms | 404, one page |
| Any signed-in session | a page there is, with a method it does not take, `HEAD` included | 405, with the methods it takes |
| Any signed-in session, with a form over the limit of 4 KiB | any form | 413, and nothing is changed |
| Any signed-in session, with a missing or wrong form token, a wrong or missing `Origin`, or a `Sec-Fetch-Site` that is there and is not `same-origin` | any form | one 403 page: *"That form was not accepted"* |
| Any signed-in session, with a `Sec-Fetch-Site` that is missing or is neither `same-origin` nor `none` | a `GET` of any page | one 403 page, the same for every page: *"Open this page from the admin pages."* |
| A code's session, or a passkey not confirmed, one that stopped being confirmed during the session included | a page that names a rider, on either listener | one 403 page: *"This page needs a confirmed passkey."* It is the same for every such page |
| The owner, with a confirmed passkey that last answered in this session more than 15 minutes ago | the same | 403 with the page that asks for the passkey, the same for each. A form sent then has done nothing |
| The owner, past a limit | the same | 429, with `Retry-After`. Nothing is read |

The six routes answer for themselves:

| What is asked | The answer |
| --- | --- |
| `GET /admin/sign-in` | the sign-in page, or 303 to Status for a live session |
| The stylesheet and the script | the file, the same for everybody |
| A challenge | the challenge, and the ids of the passkeys that may answer it, which a browser needs. That is about the owner's passkeys and about no rider |
| A code or an answer that is right | 303 to Status, with the cookie |
| One that is wrong, used or late | 400: one page for each of the two forms, the same whatever the reason |
| A wrong or missing `Origin`, or a `Sec-Fetch-Site` that is there and is not `same-origin` | 403 |
| Through a tunnel, from an address the operator did not list | 403 |
| Too many tries | 429, with `Retry-After` |
| The wrong method; a form over the limit | 405; 413 |

On the six, and with a session, where the page's own script asks (a challenge, for one) the answer has the
status above and one fixed word as JSON. A defect answers 500 with one page that says nothing about it.

An API token is never read on `/admin`, so a rider's token is the same as no token. To a signed-in session
an unknown path answers 404, because it can see the list of pages anyway.

Some of today's answers differ from this table: with no session an existing page and an unknown one can be
told apart, and a listener that refuses `/admin` leaves out three headers. Neither gives any data away,
because the page names are in this public repository. #5122 makes the table true.

**The order of building.** Two things land before any new page, in #5122: **the server's own refusal of
`/admin` on the main listener, and the test over every route**. The other locks above come next, then the
switch (D-2.10), and then the pages.

**The test that holds it.** One test reads every admin route from the router's own tables, never from a
list written by hand. It calls each one, on each listener, as every caller in the table above, and
compares status, headers and body with the answer named there. A route with no entry fails. **It runs twice,
with `OYL_INSTANCE_ADMIN_RIDER_PAGES` on and with it off.** Off, every route the setting covers must answer as
a made-up path does, and no request, one for Accounts or Rooms included, may write a look-up entry. That run
also calls suspend and lift through the admin layer's own dispatch, and is refused there: with the setting
off, the layer reaches the same three moderation routes as today. The test also:

- holds its own copy of the six routes, and fails if the dispatcher's differs;
- follows a passkey from the day it is added to the day it is confirmed, and finds all seven pages
  closed until then;
- plants an account id and a passkey id in the operator log, reads **every** route there is,
  `GET /v1/operate/log` included, and finds them only on Audit, one rider's page and, for the passkey,
  Sign-ins (D-6);
- names each data route inside a sealed request, and gets *not found*;
- asks the main listener for other spellings of an admin path (doubled and trailing slashes, dots,
  percent-encoding, capitals), and gets what an unknown path gets, or the listener's refusal, and never a page;
- calls the in-process dispatch as the main listener, and with no listener named, and is refused;
- checks that a refused request wrote no entry, used up no limit and did not restart the idle clock.

The id sweep and the owner-scoping tests cover the new store reads.

**Limits and caching.** ADR 0069 D-4's sign-in limits stand. Added: for each session, 60 reads of a page
that names a rider and 20 searches a minute; and **for the owner, across all sessions, 20 email addresses
shown an hour**, counted from the log's own entries, so that signing in again does not start a new count.
Every answer is `Cache-Control: no-store`.

**What never leaves.** No answer, error, log line, metric or page address carries a session token, a code or
a key. The form's token is in the session's own pages and nowhere else. **No metric has a label for an
account, a device or a country, and none counts one account's sign-ins by kind**: a total for the whole
instance is the most a metric says. A page address holds an account id, a page cursor, a date or a filter's
fixed word, and nothing else. **A search is a `POST`**, so a name typed into it is never in an address, the
browser's history or a log.

### D-3 — What counts as a sign-in

A sign-in is **the moment the instance opens a session for a device that proved its key**, or refuses
to. One row is written for each, in the same transaction as the session.

| Kind | When it is written |
| --- | --- |
| `new_account` | the first session of a key the instance did not know: an account was made |
| `new_device` | the first session of a key added to an existing account with a link code |
| `recovery_code` | the first session of a key added with one of the account's printed recovery codes |
| `mailed_code` | the first session of a key added with a code sent to the account's email address |
| `known_device` | a rider pressed *Connect* on a device whose key the account already had |
| `renewed` | the app renewed a lapsed session by itself, with nobody pressing anything |
| `way_out` | a suspended rider opened the one-hour session that can only export or delete |
| `refused` | the device proved a key the account holds, and was refused, with one word for why: `key_revoked`, `suspended` or `registration_refused` |

- **A mailed code is also the ordinary way to sign in on a new device**, so the two are never one word. The
  pages say *New device, with a recovery code* and *New device, with a mailed code*, and neither says
  *recovered*. A rider who also replaced their codes or removed their other devices did recover the
  account; the account's own change log says so.
- `renewed` is the app's own word (`renew: true`), so an altered app could claim either. It changes
  nothing the instance allows.
- **A failure that proves no key belongs to no account.** A bad signature, a used challenge or a closed
  registration is only counted: one number an hour for each fixed reason, with no key, name, country
  or address. Otherwise anybody could write rows against somebody else's account.
- **A flood is bounded.** At most one `refused` row an hour for each account and reason, and at most 50 rows
  a day for each account of `known_device`, `renewed` and `refused` together. Past that, only the hourly
  count grows. **The cap never drops a `new_account`, `new_device`, `recovery_code`, `mailed_code` or
  `way_out` row**: somebody who fills the day with renewals must not hide a new device behind them.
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
| kind | one word from D-3, and for `refused` one word for why | a new device nobody expected is what a stolen account looks like |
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

**The file:**

| Choice | Licence | Verdict |
| --- | --- | --- |
| **DB-IP *IP to Country Lite*** | CC BY 4.0, with a link back to DB-IP.com on a page that shows results from it | **Chosen.** Monthly, no account, a plain CSV file |
| `sapics/ip-location-db`, its public-domain country set | PDDL 1.0, no credit asked | The fallback. One person repackages it |
| MaxMind GeoLite2 | its own agreement, with an account and a key | No: another secret on the server, and duties about deleting old copies |
| A lookup service | none | **No.** It would send each rider's address to somebody |

The December 2026 file was fetched and read: 4.5 MB packed, 31 MB as text, 711,243 rows, with no gap or
overlap, so a binary search over the row starts is enough and no new dependency is needed. 771 of its IPv6
rows do not fall on a /64, so all 128 bits have to be compared.

- **The server fetches it for itself**, once a month, in a job of its own: **a separate process with no
  database, no secret and no rider's data**, that can write to one folder and nothing else. DB-IP sees the
  server's address and nothing about a rider.
- **The address is fixed.** The host is written in the code, `https` only, and the path is made from the
  year and the month alone. No setting, page or earlier answer can change either. A redirect is refused, not
  followed.
- It is never committed or built into an image.
- **It is untrusted input.** The packed file may be 16 MiB, and the job counts the bytes **as they are
  unpacked** and stops at 128 MiB, so a small file cannot unpack into a full disk. It allows 2 million rows,
  takes a country only as **two capital letters**, checks every row's shape and order, and puts the new file
  in place only when it is whole. Otherwise the old one stays. The instance checks the same again as it
  loads the file. DB-IP publishes a checksum but no signature, so the worst a hostile file can do is give a
  wrong country.
- **The credit**, on the Sign-ins page and on any page that shows a country:
  `<a href='https://db-ip.com' rel='noreferrer noopener'>IP Geolocation by DB-IP</a>`, so that DB-IP is not told
  which page the owner came from. The privacy policy and the operator guide name it too.

**In the rider's own export** go their sign-in records: time, kind, kind of device and which device. **The
country is there only for the device that makes the export.** For every other device the export says that a
country is kept and how to ask for it. An export can be made by whoever holds one of a rider's devices: a
partner, or somebody who added a device of their own. With every country in it, one lost tablet would
tell them where the rider's other devices have been. The rider loses little: each device can export its
own, and the owner answers a rider who asks. A suspended rider's export follows the same rule.

### D-5 — How long each thing is kept, and how it is cleared

| Record | Kept | Cleared by |
| --- | --- | --- |
| Sign-in records | **90 days** from the sign-in, or until the account is erased | an hourly sweep, which also runs at start |
| Hourly counts of failures with no account | 90 days | the same sweep |
| Sessions that have ended or lapsed | until the next sweep | the same sweep |
| Operator log (admin actions and look-ups) | **3 years** from the entry | the same sweep, once a day |
| Moderation log | no end date for now, as today (Q2) | nothing |

**The operator log is append-only today**: one SQLite trigger refuses any update and another any delete.
The update trigger stays. The delete trigger is to be replaced by one that still refuses to delete an entry
younger than 1,096 days, so that neither a mistake nor a page can shorten the log. (Tried on SQLite
3.51 on 2026-12-30: a new entry and one 1,095 days old were refused, one 1,097 days old was deleted.)
Each time it removes something, the sweep writes an entry of its own with the count, in the same
transaction. Rebuilding the table drops its triggers, so the migration recreates both and tests both.

**The clearing waits for the words that say so.** Two published sentences are untrue from the day the delete
trigger is replaced: the operator guide's (item 14) and the one on the operator log in `docs/moderation.md`
(item 22c, its last sentence). So the new trigger, the sweep of this log and the command below merge only once
the maintainer has approved those two, which change in the same pull request. Nothing is lost by waiting: no
entry is near 3 years old.

**A clock that jumps forward cannot clear the log.** By itself the trigger cannot see one: it reads the same
clock. So the daily sweep keeps the time of its last run in the database, and before it removes anything it
compares. If the clock is **more than 7 days ahead of the last run, or behind it, the sweep removes
nothing** from the operator log. It logs a problem line, Status says so, and it stays held until the
operator runs one command on the host that shows both times and accepts the new one. **The command writes a
log entry with both times.** No page can accept it. **The first sweep of all has no last run to compare
with: it removes nothing and records the time.** A server that was off for a week, or a restored backup,
needs that command once, and until then keeps the log longer, never shorter. A smaller jump can remove
entries at most a week early. Sign-in records and ended sessions are cleared by the clock alone: losing
those early harms no record of what the owner did.

**The account an entry is about is plain text, not a foreign key**, and so is the passkey's id. An erasure
deletes every row that refers to the account by a foreign key, so such a key would take the look-up entries
with it, and the delete trigger would then refuse the whole erasure. A test looks a rider up, erases them,
and finds the erasure done and the entries still there.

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
**in this session** within the last **15 minutes** (Q4). Past that, the page asks again before it reads
anything. This holds through a tunnel too, for the three that are served there.

**The read check**, exactly:

- **The time of the last answer is kept in the session's own record.** Two things set it: the sign-in that
  opened the session, and a read check answered in it. Not a use of the passkey in another session, not the
  time on the passkey's own record, and not the check for a change.
- The challenge is bound to one fixed action, `read`, and to the session. It is used once and is good for 2
  minutes. Only the passkey that opened the session may answer.
- **It is never accepted for a change, and a change's challenge is never accepted as a read check.** The two are
  kept as different purposes in the database, so one cannot be taken for the other.
- **The page to go back to comes from the route table.** When a page asks for the passkey, the server notes
  in the session which row of the table it was, and for one rider the account id, **only if it has the shape of
  an account id**. It is checked again before it is put in an address. The
  answer's own request names no page and no address, and one that does is refused. With nothing noted, the
  owner lands on Status. Filters and searches are not kept.

**One press, one passkey check** for each of these. The check is bound to the action and the account, single
use, and good for 2 minutes, as ADR 0069 D-4 has it: *Show* an email address; suspend; lift a suspension;
end sessions; revoke one device. Suspending and lifting also need a written reason, which the moderation log
keeps. Ending sessions or revoking a device needs a reason chosen from a closed list, which the operator log
keeps: `rider_asked`, `device_lost`, `account_misused` or `other`.

**Suspend and lift a suspension** go through the moderation routes the app uses, so the rules, the notice to
the rider and the moderation log are the same. They also write the operator log, in one transaction, as an
approval does today. Those are changes. **No page reads through the moderation routes** (D-7).

**End sessions** needs a new route for one account: the command on the host ends everybody's. ⚠️ **It does
not lock a device out.** A device that still holds its key signs in again by itself the next time it needs
the server. The page says so beside the button: *"This signs every device out once. A device that is still
set up signs in again by itself. To stop one device, revoke it below."*

**Revoke one device** is therefore on the page too, with a passkey check of its own, bound to the account
and to that device's key. It does what the rider's own *Revoke* does, in one transaction: the key is refused
from then on, its sessions end, the link codes it made are void, and an email address it added in the last
week goes. The rider's own list of account changes says that the operator did it. **The account's last
working device cannot be revoked here**, because the rider would be left with only a recovery code or a
mailed code to get back in. The devices that still work are counted inside the transaction that revokes, so two
revocations at once cannot each see the other's device and leave none. The page says so and points to *Suspend*.

**What a look-up writes**, with `OYL_INSTANCE_ADMIN_RIDER_PAGES` on (off, there is no such entry). The entry
is written **before** the page is answered. If it cannot be written, the page is not shown.

| What the owner does | The entry |
| --- | --- |
| Opens or pages through the riders list, searches it or filters it | `riders_listed`: how many were shown, and the words `searched` or `filtered`. **Never what was searched for** |
| Opens one rider | `rider_opened`: the account id |
| Presses *Show* for an email address | `rider_email_shown`: the account id, never the address |
| Opens Sign-ins | `sign_ins_listed`: how many were shown, and the account id when it is one rider's |
| Opens the Accounts or Rooms page, which show names today | `accounts_listed`, `rooms_listed`: how many were shown |
| Opens Audit | `audit_opened`: once for each admin session, so that reading the log does not fill it |
| Suspends, lifts, ends sessions, revokes a device | `rider_suspended`, `rider_unsuspended`, `rider_sessions_ended`, `rider_device_revoked`: the account id, and for the last two the word chosen for why, with how many sessions ended. Not which device |

An entry for a look-up also has the word `outside` when the browser said the page was not opened from the
admin pages (D-2.8): typed, from a bookmark, or from a link in another program.

**What an entry may hold**: the time, the source, the owner's account id, an action and an outcome from a
closed list, closed words and counts, for an accepted clock change the two times (D-5), and two new fields:
**the account the entry is about**, and, for an admin sign-in, **which passkey was used**, by the id the
Passkeys page lists. **It never holds** a name, an email address, a search, an internet address, a country, a
written reason or any other free text. A written reason goes in the moderation log, as today.

**Who adds what to the log's table.** #5122 adds the passkey field, #5119 the account field, and #5123
replaces the delete trigger. Each has its own migration, and each extends the test in D-2 for what it adds.

**Who reads the two new fields.** The routes behind Audit and one rider's page read both, and the one behind
Sign-ins the passkey. All three are in the admin listener's own table (D-2.3). **Nothing else returns
either.** `GET /v1/operate/log` answers what it answers today, and so do the app's Operate screen and the
Log page, on both listeners. The store read behind that route takes every column today. **It is to be changed to name
its columns, and not to name these**: #5122 does that in the change that adds the first of them. The test in
D-2 plants both and reads every route.

**Look-ups are not in the rider's export**, and that follows from the same rule: only the owner reads who
was looked up. A thief with one of the rider's devices would also see that the owner is looking into the
account. The export says in a sentence that such entries exist, and the policy says that a rider can ask for
the ones about them.

Not logged: the Log page, the pages that name no rider, and what the owner reads in the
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
| Email address: *Hidden*, with *Show* | to answer a rider who writes in. Hidden, so that opening the page does not reveal it. *Show* is a `POST`, and **the address is only in the answer to that one `POST`**: opened again, the page hides it. Whether it is confirmed is shown |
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

**The moderation log does not repeat those figures.** Checked in the code on 2026-12-30: the sentence with the
ceiling is written to the report alone. The instance writes three reasons of its own in the log: a moderator's
key made active, an invitation from the setup page, and what was done to a room's voice channel. All three are
fixed sentences, and the only number in any is a log entry's id. Every other reason is typed by a person. The
test in this section decides a room's own report and finds neither figure in its log entry, so a later sentence
that repeats one fails.

**So reports, appeals and the moderation log are read by the admin table's own queries, never through the
moderation routes.** Those routes return the figures, and a page that asked them and then left the figures
out would hold them for a moment and depend on nobody forgetting. They stay closed to the admin pages.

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
words searched are the action, the detail and a moderation entry's reason. The page has no form that changes or
deletes an entry.

**Never on any of them**: a ride, a route, a place, a segment, a race result, heart rate, power, weight, a
note, a goal, a document, a write-up, a picture, a model key, a recovery code, the words a rider masks,
or a privacy zone. The queries name the columns they read.

⚠️ **One thing no query can promise: what somebody typed.** A reporter's words, an appeal's grounds, a
moderator's reason and the answer to an appeal are free text, and any of them can name a ride, a street or
an illness. **The maintainer decided that these pages show them (Q7)**, because a case cannot be judged
without them. It is the one exception to decision 2, and it has these limits:

- A reporter's words and an appeal's grounds appear only on **one rider**. A moderator's reason appears
  there and on **Audit**, and so does the answer to an appeal, because the moderation log keeps it as the
  reason. Riders and Sign-ins never show or search them, and Riders shows only a count of open reports.
- Each is marked with whose words it is, and drawn as text (D-8).
- None is copied into the operator log, an error, a metric or a phone alert.

**The test** plants a different marked value in every column that holds rider data, and reads every page in
full. It is given the list of columns each page may show, so a column nobody listed fails. It covers three
cases by name: a room's own report, whose two figures and stored reason are on no page; a rider's report and
an appeal, whose words are on **one rider** and on no other page; and a moderator's reason or answer, which
is there and on Audit, and nowhere else.

**No deletion.** Each rider's page says so, and points to the rule: a rider deletes their account in the app.

**The app does not get these pages.** Its Operate and Moderation screens stay as they are, for urgent
things. That answers #5119's question.

**Phone alerts** (#5124) are fixed sentences or counts, never a name, an id, text, an address or a link.
Because of that they are not a way round this section. **Three are added here, behind
`OYL_INSTANCE_ADMIN_RIDER_PAGES`: when one admin session has read 200, 1,000 and 5,000 different riders**,
on any of the seven pages. Each is one fixed sentence: *"An admin session has now read 200 riders."*, *"…
1,000 riders."* and *"… 5,000 riders."* Each is sent once for a session and stops nothing. There are three
so that a day of ordinary work, which may pass 200, does not use up the only warning. It is for the owner
whose session somebody else is using. The accounts are counted in memory and forgotten with the session.

### D-8 — Threats considered

| Threat | What stops it, and what is left |
| --- | --- |
| **A stolen admin cookie** | It cannot change anything or show an email address, as each needs the passkey again. It can read riders for as long as the last passkey check is fresh, 15 minutes at most, or for as long as the owner keeps renewing it, and never past the session's own 2 hours. Look-ups are logged and limited, and the phone is told at 200, 1,000 and 5,000 riders. **What is left is that window** |
| **Another program on the operator's computer** | On `localhost` a browser sends a cookie to every port (ADR 0069 D-3). The pages' own host name ends that (D-2.9): another local server, or a second instance, is never sent it. A program that controls the browser itself can do what the owner can, and nothing here stops it |
| **Another person at the operator's computer** | 15 minutes without use ends the session, and the passkey asks for a fingerprint or a PIN. *Sign out* is on every page. The guide says to close the private connection when finished |
| **A hostile display name, reason or report text** | Text is always drawn as text: escaped by one function on the way out, never placed in a script, a style or a link's address. Control characters and characters that reverse the reading direction are shown as marks, so a name cannot disguise itself or its neighbour. The policy header forbids inline script. A test puts such text in every field |
| **A misconfigured or altered proxy, on the hosted instance** | The main listener refuses by itself (D-2). The admin listener reads a connection only from the host's own end of the network (`OYL_INSTANCE_ADMIN_LOOPBACK_PEERS`), and closes one from the proxy or any other container unread |
| **An altered tunnel, on a self-hosted instance** | The main listener has none of the four new pages. The admin listener refuses the tunnel's own address, which closes the direct path. ⚠️ **On Docker Desktop that is not enough.** Measured on 2026-11-15: through `host.docker.internal` the tunnel's container arrives from Docker's own gateway, exactly as the operator's browser does, and the listener cannot tell them apart. Linux Docker Engine was not measured. **So there the sign-in is the lock.** The operator's cookie is never sent to the tunnel's address, a passkey made for the admin listener's own name does not answer on another site, and one the operator has not confirmed on the host reads no page that names a rider (D-2.6). **What is left** is an operator who confirms a passkey that is not theirs, so the guide says to compare its id and time first. **The maintainer accepted this (Q8)** |
| **A deputy** | Not an admin. Has no page, no route and no different answer |
| **A malicious page the owner visits** | ADR 0069 D-4's three checks on every change: the form's own token, the exact origin, and the browser's own note of where a request came from. A look-up is a `GET`, or a `POST` for a search. Another site could never read the answer, and since D-2.8 it cannot cause the look-up either: nothing is read, logged or counted. **What is left** is a link in another program, or an address that redirects here: it can make the owner's own browser open a page, which is logged as opened from outside. Nobody else reads anything |
| **A copied backup** | It holds what the database holds: names, email addresses, 90 days of sign-ins, the logs, and the rides. The copy off the server is encrypted. A snapshot on the server's own disk is not. No session or code can be used from it, as only hashes are stored, and there is no address in it. This is a reason to keep sign-in records short, and it is a breach like any other (`docs/hosted/breach-notification.md`) |
| **A clock set wrong** | The log is not cleared until the operator accepts the new time on the host (D-5) |
| **The owner looking without a reason** | Look-ups are logged and the rider's page shows them. The owner holds the server, so this is a record and not a lock |

### D-9 — What a self-hosted instance gets

- **The same pages, once the operator sets `OYL_INSTANCE_ADMIN_RIDER_PAGES=on`**, on the admin listener only,
  with the same locks, and on Docker Desktop with the exposure in D-8, which is accepted (Q8). An operator who
  reaches the admin pages through a tunnel keeps today's pages there, and gets the new ones on the server
  machine. The Log page never shows the account or the passkey an entry names, on either listener (D-6). On
  the server machine, Audit does.
- **Sign-in records are off until the operator turns them on**, and so is the country file: with records
  off nothing is fetched. The setting's text says what will be kept, and that the operator should tell
  their riders. Turned off again, records already kept still clear at 90 days.
- With records off, the pages say *not kept here*, not *never*.
- The admin listener's own host name (D-2.9) is on every instance, so an operator adds and confirms one new
  passkey there.
- Look-ups are logged wherever the new pages are on. The operator log is cleared at 3 years on every instance,
  once the words on it are out (D-5). A self-hoster who wants to keep the log longer has their backups.

**What starts with the build, and what waits**, on every instance:

| Part | When |
| --- | --- |
| The locks on the pages that exist (D-2, 2 and 4 to 9), the new host name included | with the build, once the maintainer has approved the guide items that describe them (D-11) |
| The passkey named in an admin sign-in's log entry | the same (item 19) |
| The operator log's clearing at 3 years | with its own pull request, once items 14 and 22c are approved for it (D-5) |
| The four new pages, their routes, actions and look-up entries, and the three alerts on riders read | behind `OYL_INSTANCE_ADMIN_RIDER_PAGES`, off unless set |
| Sign-in records, and the country file | behind their own setting each, off unless set |

**On the hosted instance nothing behind a setting is switched on before the changed policy is published.** The
VPS compose file holds `OYL_INSTANCE_ADMIN_RIDER_PAGES` and the sign-in records' own setting at `off` as fixed
values until then, not as lines an `.env` file can change. Turning either on is a reviewed change to that file.
The go/no-go list in `docs/self-hosting/vps-runbooks.md` gains a line for it.

### D-10 — What this changes in earlier ADRs, exactly

| Clause | What it says | What this ADR changes |
| --- | --- | --- |
| ADR 0069 **D-1** | a code session may *"read every page, and enrol one passkey"* | it reads only the pages that name no rider (D-2.5) |
| ADR 0069 **D-1** and **D-4** | on the loopback listener the RP ID is `localhost`, and `Host` is exactly `localhost:<port>` | both are the instance's own name under `localhost` (D-2.9). D-3 names a host of that kind as the way to keep the cookie from other ports, and deferred it |
| ADR 0069 **D-4** | *"A `GET` never changes anything"* | it still changes nothing a rider or the instance has, but a `GET` that looks riders up writes a log entry and uses up a limit. In exchange a signed-in `GET` is refused when another site caused it (D-2.8), which D-4 asks only of a `POST` |
| ADR 0069 **D-4** | *"With the script blocked, every page still reads"* | true of the pages that name no rider. The seven that do need a passkey answer, which needs the script |
| ADR 0069 **D-4** | the step-up is *"bound to each change"* | there is a second kind, for reading, bound to `read` and to the session. The step-up for a change is as it was |
| ADR 0069, the answer to **Q-C**, and its amendment of 2026-11-15 | *"A passkey enrolled through the tunnel can read but not change until"* the host confirms it, and one enrolled on the loopback listener is now held to the same | until then it reads only the pages that name no rider, on either listener (D-2.6) |
| ADR 0069 **D-2**, and its amendment on `cursor` | the pages reach *"the **same** route handlers"* through *"the route table"*; nothing of the browser's query is passed on, but for one checked `cursor` | the new pages' routes are in a table of their own (D-2.3), which the public one does not include. `moderation/choke-point.test.ts` walks the public table, so the test in D-2 walks this one. Each filter and each search field is a named value, checked for shape one by one. A search comes in a form's body |
| ADR 0069 **D-5**, and its amendment on ADR 0080 | the loopback listener allows *"exactly one thing"* the tunnel does not, and the first-run setup | it also serves the four new pages, where `OYL_INSTANCE_ADMIN_RIDER_PAGES` is on, and they are served nowhere else |
| ADR 0069's amendment of **2026-11-15**, point (2) | the tunnel's container can reach the loopback listener on Docker Desktop. The maintainer accepted that while the listener gave nothing the tunnel did not, but for the instance card and, later, the first-run setup and the emergency kit | the listener now gives riders' data the tunnel does not, so that acceptance did not cover it. The maintainer accepted it again for this, on 2026-12-30 (Q8) |
| ADR 0069 **D-8** | *"No detail names an athlete, a passkey's id, a code or an address."* | an entry may name the account it is about, and an admin sign-in the passkey. Both are fields of their own, so the *detail* still names neither. A code or an address is still never there. Some reads are now logged |
| ADR 0069 **D-9** | *"The admin layer reaches exactly three moderation routes"*; *"the four the Moderation screen shows, and nothing more"*; *"No email, no address, no device, no ride, no other field of the athlete row"*; *"the one place the admin pages show other riders' personal data"* | the admin layer also reaches suspending and lifting a suspension. Reports, appeals and the moderation log it reads with its own queries, and those routes stay closed to it (D-7). It also ends one account's sessions and revokes one device, which are new routes in its own table. Riders shows the fields in D-7. **Still no ride and no internet address.** The Accounts page keeps its four fields |
| ADR 0105 **D-5.2** | reading only *"to run the service they asked for, to answer their own request, or under a legal duty"*; *"each action in the operator log"* | the reasons stand. *Action* now includes looking a rider up, and the entries are kept 3 years |
| ADR 0105, amendment of 2026-12-04, **point 7** | the address is held in memory only; anything that would make that false *"needs a privacy-policy change first"* | **it stays true.** The address gains one more use while in memory. The policy changes first all the same, because a country is kept |
| ADR 0047 **D-7** | the suspend routes, the moderator reads, the device list and the recovery address travel sealed, and *"a payload in phase 1 has no plaintext route at all"* | every such route stays sealed-only for an app. The admin listener shows the same facts through its own routes, over the operator's private connection, with no company in between |
| ADR 0080 **D-1** | ADR 0069 serves *"the loopback pages on `localhost` only"* | the setup stays there. The admin pages move to the instance's own name (D-2.9) |
| ADR 0080 **D-7** | the passkey step: *"a passkey enrolled in the wizard reads and changes nothing until it is confirmed on the host"* | until then it reads only the pages that name no rider, as ADR 0069 Q-C's row says. The step gives the owner the new address directly, and not `localhost` with `/admin` after it |

Everything else in the four stands: the rest of ADR 0069 D-4 (the cookies, the form's token, the headers, the
sign-in limits), its D-6 and D-7 (how the pages are built), and ADR 0105 D-5.3 (no coordinate in any log).

### D-11 — Published words that have to change, proposed

**None is changed by this ADR's pull request.** The maintainer has them and has not answered (Q6), so every
sentence here is a draft, with no exception. The policy and the other pages are published before anything here
is switched on for the hosted instance, with the *Last updated* date moved.

**The operator guide goes with the code it describes.** The items on the locks of the pages that exist are 17
to 21h, except 21 where it speaks of the new pages. The maintainer approves them **before the pull request
that builds those locks merges**, and they change in that pull request. Where 18 or 19 names a new page or a
look-up, that part waits, as 21's does. Items 14 and 22c, on the clearing of the log, go the same way with the
pull request that builds it. Everything else waits for the published words.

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
   > | A record of each sign-in, on the project's hosted instance | when this device signed in, how (a new account, a new device linked with a code, with one of your recovery codes or with a code sent to your email address, a device you already use, the app renewing its sign-in by itself, a suspended account signing in to export or delete, or refused), which of your devices, whether it was the Android app, the iOS app or a browser, and the country your internet address was in. Never the address. It is not a record of when you ride or use the app: one sign-in lasts up to 30 days. We use it to spot an account somebody else is using and to help you when you ask. It is in your account export, except the country your other devices signed in from: each device's export has its own, and you can ask us for the rest. The country comes from a file on the server, [IP Geolocation by DB-IP](https://db-ip.com). Anybody else's instance keeps no such record unless its operator turns it on | when this device signs in, and about once every 30 days after that when the app renews it | it is cleared after 90 days, and erased with your account: press *Delete my account on this instance* |

4. *What we do with that access*. Now:
   > A moderation decision, such as a suspension, is written to the server's moderation log and not to the operator log, except a registration decision made from the admin pages, which is written to both logs. **Reading is not logged**, and the owner, who signs in to the server itself, can also read its database and backup files directly, which leaves no entry anywhere.

   Proposed:
   > A moderation decision, such as a suspension, is written to the server's moderation log, and one made from the admin pages to both logs. The admin pages show the owner each account: its name, username and id, when and how it joined, its devices and sign-ins, its email address if the owner presses *Show*, its consents, how much it stores, and the reports, appeals and decisions about it, in the words they were written in. They never show a ride, a place or anything about your health, except where somebody wrote about one in a report, an appeal or a decision. From there the owner can also suspend an account, end its sign-ins or revoke one of its devices, and each is logged. **Looking up a rider there is logged**, with your account id, before the page is shown. Only the owner reads that log. Reading in the app's Moderation and Operate screens is not logged, and the owner, who signs in to the server itself, can also read its database and backup files directly, which leaves no entry anywhere.

5. *The companies that run it for us*, the ntfy row. Now:
   > carries the server's alerts to the owner's phone, including one at every sign-in to the server itself

   Proposed:
   > carries the server's alerts to the owner's phone, including one at every sign-in to the server itself or to its admin pages, one when a report comes in, and one when many accounts have been looked up, with nothing about who or what

6. *How long it keeps things*, added after *"Your email address, until you clear it or delete your account."*:
   > The record of each sign-in, for 90 days. The operator log, for 3 years: it can hold your account id, where the owner looked your account up or changed something about it, but never your name or your email address. Those entries are not in your account export. Ask us, and we will tell you the ones about you.

7. *Erasing your account from the app*. Now:
   > It keeps its moderation log, the record of what its moderators did and to whom, and,

   Proposed:
   > It keeps its moderation log, the record of what its moderators did and to whom; its operator log, which can hold your account id for up to 3 years and never your name; and,

8. *The App Store's privacy label*. Now:
   > Coarse Location is that internet address.

   Proposed:
   > Coarse Location is that internet address, and the country the project's hosted instance keeps for 90 days when you sign in.

**8a.** The same paragraph's list. Now:

> Photos or Videos, and Other User Content.

Proposed:
> Photos or Videos, Other User Content, and Other Usage Data.

And added after item 8's sentence:
> Other Usage Data is the record of each sign-in that the project's hosted instance keeps for 90 days.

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
| 21 | *"Until the owner rules on it, **this listener grants nothing the tunnel does not**."* | *"An edge that did so would still have to sign in. **Riders, Sign-ins and Audit are on this listener and not on the tunnel, so here the sign-in is what protects them**: they open only for a passkey made for this listener's own address and confirmed on the host. Before you confirm a passkey, check that its id and the time it was added are those of the one you just added."* The measurement before it stays as it is.  |

**21a. The address of the admin pages on the server machine.** Everywhere the guide gives `http://localhost:8788` for `/admin`
(and `docs/self-hosting/home-machine.md` and `docs/self-hosting/vps.md` do too), it becomes:
> *"the address that `operator admin-code` prints, which looks like `http://oyl-abcd1234.localhost:8788/admin`. Each instance has its own, so another program on this computer is never sent your sign-in. `localhost:8788/admin` shows you the right one. A passkey you added at `localhost` does not work here: mint a code, add one again, confirm it on the host, and revoke the old one."*

The first-run setup stays at `http://localhost:8788/setup`.

**21b to 21h. More of the guide that the locks make untrue**, and one sentence of the setup page. They are open
like the rest, and wait for the maintainer with 17 to 21a.

| | Now | Proposed |
| --- | --- | --- |
| 21b | *"and reads with no script; only a passkey ceremony needs the page's one script."* | *"and, if it names no rider, reads with no script. A page that names a rider first asks for your passkey, which needs the page's one script."* |
| 21c | *"the instance checks that `Host` is `localhost:<the port it listens on>`, so a remapped port would be refused. Open it as **`localhost`**, not `127.0.0.1`. An IP address cannot be a passkey's RP ID, and the page answers only to `localhost`."* | *"the instance checks that `Host` is its own name, `oyl-` and eight letters and digits and `.localhost`, with the port it listens on, so a remapped port would be refused. Open it by that name, not as `127.0.0.1`: an IP address cannot be a passkey's RP ID. `localhost` serves the first-run setup, and for `/admin` only tells you the right address."* |
| 21d | *"It has its own origin (`http://localhost:8788`)"* and *"its own passkeys (RP ID `localhost`)"* | *"It has its own origin (the instance's own name under `localhost`, with the port)"* and *"its own passkeys (RP ID that same name)"* |
| 21e | *"**Not settled.** The owner has not yet ruled on the departures from ADR 0069 recorded in its 2026-11-15 amendment (a loopback passkey here needs `admin-passkeys confirm`, and the tunnel container can reach this listener on Docker Desktop), nor approved screenshots at the server machine and through the tunnel. Treat this section as provisional until that ruling."* | *"**Settled on 2026-12-30** (ADR 0130). A passkey added here needs `admin-passkeys confirm`, as one added through the tunnel does. The tunnel container can reach this listener on Docker Desktop, and the owner accepted that, because the sign-in still stops it. The owner has not yet approved screenshots at the server machine and through the tunnel."* |
| 21f | *"**Not measured.** Microsoft Edge, and the dedicated `*.localhost` host name (deferred again)."* | *"**Measured with a real passkey on this listener's own name**:"* and the browsers in which #5122's trial worked, then *"**Not measured**:"* and the rest |
| 21g | *"Any page or program on the machine can reach `localhost:8788`, and a `localhost` cookie is sent to every port (ADR 0069 D-3). Every `POST` must come from exactly `http://localhost:8788`, so a page on another port is refused. A program that copies the cookie can still read pages."* | *"Any page or program on the machine can reach port 8788. The sign-in cookie is sent to this listener's own name and to no other, and every `POST` must come from exactly that address. A program that copies the cookie can still read pages, and those that name a rider for as long as your last passkey check is fresh."* |
| 21h | the setup page's own step: *"On the Passkeys page, add a passkey. It reads every page, and changes nothing until you confirm it: the first command shows its id, the second confirms it."* | *"On the Passkeys page, add a passkey. Until you confirm it, it reads only the pages that name no rider, and changes nothing: the first command shows its id, the second confirms it."* |

22. And a new section, *Riders, sign-ins and the audit log*: what each page shows; the three settings (the
    pages themselves, `OYL_INSTANCE_ADMIN_RIDER_PAGES`; sign-in records; and the country file with its
    credit), all off; that an operator who turns records on should tell their riders, with words they may
    copy; what is logged and for how long; and how to work safely: a browser profile for these pages alone,
    *Sign out*, and closing the private connection.

**`docs/self-hosting/vps-runbooks.md`**: a row for the monthly file in section 3's table of what the server
sends out, and the line in section 4 that D-9 names. **`docs/self-hosting/vps.md`** gains the list of alerts sent,
which #5124 writes.

**`docs/moderation.md`**

| | Now | Proposed |
| --- | --- | --- |
| 22a | *"Every device key the rider holds is refused at sign-in, every session they had ends at once, and other riders stop seeing them. **Nothing they own is deleted.**"* | the same, and *"You can also do this from **Riders** on the admin pages. It is the same action, with the same notice to the rider and the same entry in this log."* |
| 22b | *"The rider can sign in again and is visible again."* | the same, and *"This too can be done from **Riders**."* |
| 22c | *"The **operator log** (#2602, migration 0040) — what the owner did as the instance's operator, from the app's Operate area or the CLI — is kept the same way: append-only in the schema, **kept when an account is erased**, and refused to `migrate … down` while it holds an entry"* | *"The **operator log** (#2602, migration 0040) is what the owner did as the instance's operator, from the app's Operate area, the admin pages or the CLI, and which riders the owner looked up on the admin pages. It is append-only in the schema too, **kept when an account is erased**, and refused to `migrate … down` while it holds an entry. Unlike the moderation log, **each entry is cleared after 3 years**, and the instance logs that it did so"* |
| 22d | *"It also means **do not write a rider's personal details into a reason**. Write what they did."* | the same, and *"The admin pages show the reason too, to the owner alone."* |

**Google Play's Data safety form** (`apps/mobile/src/android/data-safety.ts`)

| | Row | Now | Proposed |
| --- | --- | --- | --- |
| 23 | Location — approximate location | collected, not shared, optional; *App functionality* | the same, and the purpose *Fraud prevention, security, and compliance*. The reason gains: *"The project's hosted instance works out the country from the address when the rider signs in, keeps the country with the account for 90 days, and never the address"* |
| 24 | Personal info — User IDs | *App functionality*, *Account management* | the same, and *Fraud prevention, security, and compliance*. The reason gains: *"The project's hosted instance keeps when and how each device signed in, for 90 days"* |
| 25 | App activity — Other actions | not collected, in the one row *App activity* | a row of its own (Q5): collected, not shared, optional; *Fraud prevention, security, and compliance*. The reason: *"The project's hosted instance keeps when and how each device signed in, for 90 days. It is not a record of what the rider does in the app"*. The rest of *App activity* stays not collected, but for *Other user-generated content*, which has its row |

**Apple's App Privacy label** (`apps/mobile/src/ios/app-privacy.ts`)

| | Row | Now | Proposed |
| --- | --- | --- | --- |
| 26 | Coarse Location | collected, linked to you, *App Functionality* | no change to the answer: Apple counts security under *App Functionality*. The reason gains the sentence in 23 |
| 27 | User ID | collected, linked to you, *App Functionality* | no change to the answer. The reason gains the sentence in 24 |
| 28 | Other Usage Data | not collected | collected, linked to you, not used for tracking, *App Functionality*, where Apple counts security (Q5). The reason is the one in 25 |
| 29 | Product Interaction | not collected | no change: nothing records what a rider does in the app |

The forms are filed again with the app version that follows, and not later than the day records are
switched on, because the answers are about the service as well as the app.

## The questions, and the answers

Answered by the maintainer on 2026-12-30, but for Q6. Q1 was the author's to settle.

- **Q1 — The country file.** Settled in D-4 as a technical choice: DB-IP's, with its credit line. The other file
  needs no credit but depends on one person.
- **Q2 — How long is the moderation log kept?** Decision 5 keeps *admin actions* 3 years, and the policy names
  no term for the other log. **Answer: no end date for now.** It is the evidence a suspended rider's appeal
  rests on, so its term is decided with reports and appeals. The Audit page says which log an entry is from.
- **Q3 — Is reading in the app logged?** The app's screens show open reports and riders who wait. **Answer:
  no**, and the proposed words say so.
- **Q4 — How often is the passkey asked for?** **Answer: every 15 minutes** for reading, and every time for an
  email address or a change. Shorter is safer against a stolen cookie and more tiring.
- **Q5 — Is a sign-in *activity* for the stores?** Google has *Other actions* and Apple *Other Usage Data*, and
  neither names a sign-in. **Answer: declare it in both**, as collected, linked to the account and for
  security, because declaring too much is the smaller mistake. Items 8a, 25 and 28 have it.
- **Q6 — The words in D-11.** ⚠️ **Open.** Nothing is published, and nothing here that has a setting is
  switched on for the hosted instance, until the maintainer has read them and answered. The guide items on the
  locks are asked for first (D-11).
- **Q7 — Are the words typed in reports and appeals shown?** Decision 2 says the Riders page never shows a ride,
  a place or health data. No query fetches any, but a reporter or a rider can write about one. **Answer: yes,
  within D-7's limits**, as a stated exception to decision 2, and the policy is to say so (items 4 and 9). The
  other way was to leave the words to the app's Moderation screen. Decision 2 would then have no exception,
  and a case could not be judged from the computer.
- **Q8 — Is the exposure on Docker Desktop acceptable?** On a self-hosted instance there, a tunnel that somebody
  altered can connect to the admin listener, and the sign-in is then what stops it (D-8). **Answer: yes, with
  the guide saying so** (item 21). It would need a passkey the operator confirmed on the host, and the hosted
  instance is not affected. The other way was to serve the four new pages only where the operator has set
  `OYL_INSTANCE_ADMIN_LOOPBACK_PEERS`. On Docker Desktop that would have kept the operator out as well, and it
  would not have kept the tunnel off the listener.

## Consequences

- The owner can find a rider, help them and act, from a computer. The app keeps the urgent things.
- The hosted instance knows something about riders it did not: roughly monthly, which country each
  device signs in from. That is why it is short-lived, in the rider's own export and in the policy first.
- Every look-up leaves an entry, and an entry holds an account id that outlives the account by up to
  3 years. The words say so.
- The owner adds and confirms one new passkey, because the admin listener's address changes (D-2.9).
- No signed-in admin page opens from a link on another site. One more press opens it.
- The owner is asked for the passkey more often, and on Accounts, Rooms and Log too. Those three no longer
  open with a code, with a passkey the host has not confirmed, or with the page's script blocked.
- An operator who uses only the tunnel has to go to the server machine for these pages.
- One new monthly download, on instances that turn records on.
- #5122 is built first, and begins with the main listener's own refusal and the test over every route (D-2).
  It carries the other locks too, and the other three use them. Each is reviewed for security on its own
  before it merges.

**What would make this wrong**

- One of the four new pages answering on a main listener, for anybody, or on any listener with their setting
  off.
- Any page that names a rider opening for a code, or for a passkey the host has not confirmed.
- A route on no session that is not one of the six, or a second place where the log's two new fields are read.
- An internet address found in the database, a log or a backup.
- The records used to say who is active, or shown as a chart by rider.
- A second person needing the pages: D-2 has one admin.
- A browser the operator needs in which a passkey does not work with a name under `localhost`.
- DB-IP changing its licence or asking for an account. The file is then replaced or dropped, and the
  country is `unknown`.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-30** — **[ADR 0131](0131-the-wrong-address-answer-gives-no-address.md) supersedes one part of
  D-2.9: that the answer at a wrong address gives the right one**, and the same words in D-2's table
  ([#5122](https://github.com/openzigs/onyourleft/issues/5122)). **Accepted** by the maintainer on that
  date. The rest of D-2.9 stands. This entry only points there. The body above is not edited.
- **2026-12-30** — **[ADR 0132](0132-how-the-riders-pages-log-count-and-ask-again.md) changes parts
  of D-2, D-2.10, D-6 and D-7** ([#5119](https://github.com/openzigs/onyourleft/issues/5119)): how a day's look-ups are
  counted and what the phone is told, that Accounts and Rooms are logged whatever the setting says, the order of
  an entry and its read, a withdrawn consent, the owner's own account, and that a decision with a passkey check of its own does not wait
  for the one reading needs. **Accepted** by the maintainer on 2026-12-31. The rest of those parts stands.
  This entry only points there. The body above is not edited.
- **2027-01-01** — **[ADR 0133](0133-the-way-out-is-recorded-once-an-hour-and-is-no-first-sign-in.md) changes two
  parts of D-3** ([#5122](https://github.com/openzigs/onyourleft/issues/5122)): how often a suspended account's way
  out is recorded, and that it is not a device's first sign-in. **Accepted** on that date. The rest of D-3 stands. This
  entry only points there. The body above is not edited.
- **2027-01-02** — **The pages about riders are switched on for the hosted instance (D-2.10, D-11, Q6)**
  ([#5326](https://github.com/openzigs/onyourleft/pull/5326)). The maintainer approved the published words on
  them, and they are out: what the pages show the owner, that a look-up is logged and how to ask for the
  entries, and what the phone alerts say. The words on the records of sign-ins are still open, so
  `OYL_INSTANCE_SIGN_IN_RECORDS` and `OYL_INSTANCE_COUNTRY_FILE` stay `'off'` there. The body above is not
  edited.
