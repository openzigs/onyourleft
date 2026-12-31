# ADR 0132: How the riders pages log a look-up, count a day of them, and ask for the passkey again

- **Status**: **Proposed**, 2026-12-30. The maintainer decides. Nothing that depends on it may merge before
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, who has not decided yet. The security review of the design for
  [#5119](https://github.com/openzigs/onyourleft/issues/5119) asked for the changes, and the author wrote this
- **Issue**: [#5119](https://github.com/openzigs/onyourleft/issues/5119), under the epic
  [#5120](https://github.com/openzigs/onyourleft/issues/5120)
- **Number**: **0132**, the next free one after ADR 0131
- **Supersedes in part**, once accepted: [ADR 0130](0130-administering-riders-from-a-computer.md) **D-2.10**
  and **D-6**, for the look-up entries of Accounts and Rooms; **D-6**, for the order of the entry and the read, and for when the passkey is asked for again; **D-2**, check 8
  and its row in the table, for the three forms that change something on Accounts and Rooms;
  and **D-7**, for the three phone alerts, for a consent that was withdrawn, and for revoking a device of the
  owner's own account. ADR 0130 gains one dated `## Amendments` pointer
  here ([ADR 0013](0013-adr-amendments.md)), and no other word of it is changed
- **Leaves standing**: everything else in ADR 0130, its first rule above all: nobody but the owner gets what these
  pages show, and every route is locked

## Context

ADR 0130 decided what the pages about riders show and how they are locked. When they were designed against the code,
a few of its sentences turned out not to fit together, or to do less than they were meant to:

- **The phone alerts counted in memory, for one session.** A new sign-in, or a restart of the server, started
  the count again. Somebody using the owner's session could read every rider and set none of them off. They
  also stopped nothing.
- **The entry is written before anything is read, and says how many riders were shown.** That number has to be
  read first.
- **Accounts and Rooms** show riders' names today, and opening them leaves no entry. ADR 0130 logs them only
  with the new setting on.
- **"Or withdrawn".** The server deletes the record when a rider withdraws the consent to AI write-ups, or to a
  model choosing bot tactics. It cannot tell a consent that was withdrawn from one never given.
- **The owner's own account** is in the list like any other. Revoking the owner's device there would shut the
  owner out of the admin pages.

## Decision

**D-1. A day's look-ups are counted from the log, over every session, and the owner's phone is told.** Each entry for
a list says how many riders it showed. The numbers of the last 24 hours are added up, whichever session made them.
An opened rider counts as one, and so does each other account that page names, once each: who reported the rider, who
closed a report, who decided something. The entry says how many. A restart or a new sign-in starts nothing again. The log does not say who was shown,
so a rider shown twice counts twice. When the day reaches 200, 1,000 or 5,000, the log gets an entry, `riders_shown`,
with the number reached, at most once for each number in 24 hours, and the phone is told from that entry. The three
sentences ADR 0130 fixed would no longer be true, so they become:

> The admin pages have shown riders’ details 200 times in the last day.

and the same with 1,000 and with 5,000. The day's count stops nobody. If it did, the owner's own reading would use up
its three stops for the day, and somebody after them would meet none.

**D-2. One answer of the passkey shows 200 riders, and the page that reaches 200 is the last.** Each session holds how many
riders it has shown since its passkey last answered. The look-up that brings the number to 200 is answered. After it
the session shows no page about riders until the passkey answers again, which starts the number at 0. So does a new
sign-in with the passkey, in its own session. This is beside the 15 minutes of ADR 0130 D-6, and whichever comes
first asks.

- **The most one answer can show** is 199 and one page more. On Riders a page is at most 50, so it is **249**.
  Accounts shows everybody who is waiting on one page, and Rooms everybody who is in a room, so there it is 199 and
  that page, however long it is.
- **Look-ups sent together are no way round it.** The passkey's answer is read, the entry written and the number
  added to in one transaction, before any rider is shown. One look-up is finished before the next begins.
- **Approve, Refuse and End room are not stopped by it, nor by the 15 minutes.** Otherwise nobody could be
  approved while 200 or more wait: Accounts shows them all, which uses the answer up, and the decision made from
  that page would be sent away to a check that leads back to the same page. Each of the three carries an answer of the
  passkey made for that one change: at most 2 minutes old, bound to its action and its fields, and used once. It is
  asked for more strictly than reading is, so nothing is lost by not asking for the other one as well. **This
  changes check 8 of ADR 0130 D-2's order, and its table's row for a passkey that last answered more than 15
  minutes ago, for these three forms and no other.** Every other check stands: the owner, the confirmed passkey,
  the session, the listener, where the form came from, and the limit of pages a minute.
- **Such a change does not count as an answer to read with.** It leaves the number of riders shown as it is. If the number was used
  up or the 15 minutes were over, the page it is answered with says what came of the change, shows nobody, writes no entry of a
  list, and holds the check in their place.

**D-3. Accounts and Rooms are logged, counted, stopped and told of on every instance that has admin pages**, with
`OYL_INSTANCE_ADMIN_RIDER_PAGES` on or off. The entry says how many riders were shown, and nothing else about them. On Rooms it counts each
name the page draws, so a host who rides too counts twice: another rider may have the same name.
The page a decision or an ended room is answered with shows riders too, so it has an entry as well.

⚠️ **This makes a published sentence untrue.** The privacy policy and the consumer health data policy say
*"Reading is not logged"*. Their new words need the maintainer's approval before a server that uses them runs this.

**D-4. The count, the entry and the rows are one transaction, in that order.** First the owner and the passkey's answer are checked again,
then the riders are counted, then the entry is written, and only then is a rider read. If any step fails there is
no page and no entry. Which AI service and model are in use now is asked last. If that fails there is an entry and
no page. Accounts and Rooms read through routes of their own, so there the rows are read first, and
the entry is written before the page is drawn. If it cannot be written after a decision that was already made, the
page says the decision's outcome only as far as it knows it, and shows no rider.

**D-5. A withdrawn consent is shown as none in force.** The page says *"None in force"* for a consent the server
holds no record of. The server keeps nothing new so that the page could say more. The consent to health data
keeps its history already, and all of it can be reached.

A consent to AI write-ups is for one service, and one to a model choosing bot tactics is for one model. When the
rider's key or the server's setting names another one since, the server does not act on the old consent. The page
then says *"None in force"* too, and when the earlier one was given. It never says which service or model that was.

**D-6. The owner's own account is not changed here.** Ending its sessions and revoking its devices are refused, and
the page points to the app.

**D-7. What the design settles inside ADR 0130's rules**, written down so that a review can hold the code to it:

- **The next page of a list goes on from an account's id alone.** Sorted by name, the usual way would put a name
  in the address.
- **The account an entry is about** may be named only by an entry about one rider, and only when an account has
  that id. The schema holds the first, and that it looks like an id. Any id the server's own pages accept is allowed, so that
  no account is one whose page cannot be opened.
- **A name a moderator hid from other riders** is shown to the owner as it is.
- **A page about one rider closes by itself after 12 minutes, and says so 2 minutes before.** One press on *Stay on this
  page* opens it again, with every lock, a new entry, and the passkey if its answer is too old. If nothing is pressed
  the page goes to one that names nobody, says why, and leads back to that rider. Before that page is drawn the
  server drops the session's passkey answer, so the way back, and every other page about riders, asks for the
  passkey first. Whoever is at the screen by then may not be the owner. That page opens only from the admin pages, so
  no other site can cause it, and it touches no other session. It is 12 minutes and not the 15 first
  drafted because a session ends after 15 without use: the page would have ended at the sign-in, with no word why.
  Within 13 minutes of the sign-in's own end, 2 hours after it began, the page closes a minute before that end, and
  with less than 2 minutes left, at half of what is left. It
  then says that the sign-in ends, and offers no press, because none would help. The page it closes to does not count as
  use of the session: nobody pressed anything.
- **The note that the page is about to close stays in sight as the reader scrolls**, unless it would take up more than
  a third of the screen, as large text on a small one does. Then it stays at the top of the page and covers nothing.
- **When a key was last used is on no page about riders**, as ADR 0130 D-3 says. *Last signed in* says *Not kept here*.
- **A dismissal leaves the page when its reporter's account is erased.** Its entry names a report and nobody else, and
  the report goes with the reporter. The server can give a later report the same number, about somebody else. So an
  entry is taken to be about a report only when that report is about this rider and was closed with the entry, at the
  same time and by the same moderator, or, for a refused action, was already there. Where it is not, no report number
  is shown.
- **An email address is hidden after 2 minutes, and the reader stays where they are.** The pages' own script does it,
  under the content policy they already have. A `Refresh` header does the same work where the script does not run: it leads
  to the closed page after 12 minutes, or after 2 with an address on it. The script stops that header once the page has
  loaded. This was measured on 2026-12-30 with pages made for it: Chromium, Chrome and Firefox stop it. WebKit does
  not, so there the page with an address closes after 2 minutes. These pages cannot be used in WebKit on the server
  machine today, because it does not keep their cookie.
- **The script counts by the clock on the wall as well**, so a computer that slept closes the page when it wakes.
- **Signing out tells the browser to clear its stored copies.**
- **A page about one rider opens only from the admin pages.** A typed address or a bookmark does not open it.
- **The answer to *Show* is the rider's page with the address on it**, so it counts as an opened page does once more, and has an
  entry for the page beside one for each address. An account can have several addresses. If showing all of them
  would pass the 20 of an hour, none is shown, and one entry says `refused`. An account with more than 20 can never be
  shown them here. The page says that, in place of *Show*.
- **Suspending from a page has shorter texts than in the app**: 300 characters for the reason, 800 for the facts and
  300 for each ground, because a form is at most 4 KiB. A longer statement is written in the app.
- **A rider whose device the operator revoked is told in the app's list of account changes.** An app installed
  before that change is not told: it reads the rest of its list as before. If an email address went with the
  device, the line says that a recovery address was removed, and not which.

## Consequences

- Somebody at the owner's session is stopped after 200 riders, or 249 at the most on Riders, and has to hold the
  passkey to go on. That is so every time, and not three times a day.
- An owner who reads through a long list is asked after every fourth full page. With 1,000 riders that is 20 pages, and the
  passkey is asked for four times on the way, beside the 15 minutes.
- Opening the same ten riders over and over also reaches 200. So does deciding on a long queue: each decision shows
  the rest of it again. With 40 waiting, the sixth decision is made but its page shows nobody, and the passkey is
  asked for a second time to see the queue. With 200 or more waiting that is so after every decision. No decision
  is refused for it, and no reason that was typed is lost by it. That is accepted for now: the count would
  otherwise need to keep who was shown. Showing the queue some at a time will ask less often and show less.
- After the day's count has said 5,000 it says nothing more until 24 hours have passed since. Nothing is stopped by
  the day's count, then or before. Each session still stops at its own 200, and every look-up still has its entry.
- The log grows by one line for each page of riders shown. It is limited by the 60 pages a minute of ADR 0130.
- Once an entry names an account, the database cannot be taken back to before the migration that added it, and
  going back to an earlier version means restoring a backup.
- The pull request that builds this may not merge before the maintainer has accepted this ADR and approved the
  words, the two published sentences of D-3 included.

**What would make this wrong**: an owner who is asked for the passkey so often that they stop reading why. The
numbers are in one place in the code.

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-31** — **Accounts shows the riders who wait 10 at a time**, the longest wait first
  ([#5119](https://github.com/openzigs/onyourleft/issues/5119)). This is what the Consequences above say will ask
  less often and show less. **Proposed** on that date and not yet accepted.
  - Each page is logged and counted by the riders on it, with every lock Accounts has. So the most one answer can
    show there is 199 and 10 more, **209**, in place of 199 and everybody who waits (D-2). Rooms is as it was.
  - An owner who decides on a long queue is asked for the passkey about once in 20 decisions, and no longer after
    every one with 200 or more waiting.
  - A page has a number in its address, and no account's id. A decision is answered with the page it was made on,
    where the riders behind have moved up, or with the last page when that one is empty now. The passkey check leads
    back to that page as well. If somebody else decides in the meantime, a rider can move to the page before the one
    that is open. Nobody leaves the queue by that, and the count of all who wait is on every page.
  - The server still reads the whole queue for itself, to know who is on a page and whether a decision was made.
- **2026-12-31** — **The note that a page about a rider is about to close stays in sight up to half of the screen's
  height**, and not a third (D-7). The script keeps what takes the focus clear of it, by the note's own height.
- **2026-12-31** — **Of two decisions in one second by one moderator that say the same report number, only the newer
  is about the report that is there** (D-7). A refused action in the second its report was made shows no number.
- **2026-12-31** — **An account is suspended, or let back in, on a page of its own, and what is typed there can be lost**
  ([#5119](https://github.com/openzigs/onyourleft/issues/5119)). It opens from the rider's page. **Proposed** on that date
  and not yet accepted.
  - It shows what is needed to decide about the right person: the name, the account id, the state, and the number of the
    report it answers. It shows no email address, no device and no history. It has every lock of a rider's page, its
    entry and its count.
  - It closes as a rider's page does (D-7). It says at its start when, and that what is typed is not kept. The note 2
    minutes before says to send the text now or to copy it, and that opening the page again loses it.
  - What is typed is kept nowhere until the change is sent: not on the server, in the browser, in an address or in a
    log. While the passkey is asked for, the server keeps a hash of the whole change for up to 2 minutes, as for every
    change.
  - The three forms of D-2 stay the only ones that need no answer from the last 15 minutes. So that this form is not
    refused for that, its page opens only on an answer from the last 3 minutes that has a rider left to show after
    this one. Otherwise it asks for the passkey first and leads back. What is wrong with the text is said before the
    passkey is asked for, and a check that is cancelled or fails leaves the text in the form.
  - **The limit this leaves is one of accessibility.** Somebody who writes slowly, or who uses a switch or their voice,
    may need longer than 12 minutes and can lose the text. They can write it elsewhere and paste it, or suspend from
    the app's Moderation screen, which does not close by itself.
  - A moderator's account cannot be suspended, here or in the app. **Ending the sessions and revoking a device do work on a
    deputy's account**, with the same locks and entries, so that the owner can act when a deputy's device is lost. They do
    not on the owner's own account (D-6).
