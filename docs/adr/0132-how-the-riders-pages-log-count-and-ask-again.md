# ADR 0132: How the riders pages log a look-up, count a day of them, and ask for the passkey again

- **Status**: **Proposed**, 2026-12-30. The maintainer decides. Nothing that depends on it may merge before
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, who has not decided yet. The security review of the design for
  [#5119](https://github.com/openzigs/onyourleft/issues/5119) asked for the changes, and the author wrote this
- **Issue**: [#5119](https://github.com/openzigs/onyourleft/issues/5119), under the epic
  [#5120](https://github.com/openzigs/onyourleft/issues/5120)
- **Number**: **0132**, the next free one after ADR 0131
- **Supersedes in part**, once accepted: [ADR 0130](0130-administering-riders-from-a-computer.md) **D-2.10**
  and **D-6**, for the look-up entries of Accounts and Rooms; **D-6**, for the order of the entry and the read;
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

**D-1. A day's look-ups are counted from the log, over every session.** Each entry for a list says how many
riders it showed. The numbers of the last 24 hours are added up, whichever session made them. An opened rider
counts as one. A restart or a new sign-in starts nothing again. The log does not say who was shown, so a rider
shown twice counts twice.

**D-2. At 200, 1,000 and 5,000 the pages ask for the passkey again.** The look-up that reaches one of them is
answered. The session it was made in then shows no other page that names a rider until the passkey has answered.
The log gets an entry, `riders_shown`, with the number reached, at most once for each number in 24 hours. The
owner's phone is told from that entry. The three sentences ADR 0130 fixed would no longer be true, so they become:

> The admin pages have shown riders’ details 200 times in the last day.

and the same with 1,000 and with 5,000. This counts and stops only with `OYL_INSTANCE_ADMIN_RIDER_PAGES` on.

**D-3. Opening Accounts or Rooms is logged on every instance that has admin pages, with the setting on or off.** The
entry says how many riders were shown, and nothing else about them. The page a decision or an ended room is
answered with shows riders too, so it has an entry as well.

⚠️ **This makes a published sentence untrue.** The privacy policy and the consumer health data policy say
*"Reading is not logged"*. Their new words need the maintainer's approval before a server that uses them runs this.

**D-4. The count, the entry and the rows are one transaction, in that order.** First the owner is checked again,
then the riders are counted, then the entry is written, and only then is a rider read. If any step fails there is
no page and no entry. Accounts and Rooms read through routes of their own, so there the rows are read first, and
the entry is written before the page is drawn. If it cannot be written after a decision that was already made, the
page says the decision's outcome only as far as it knows it, and shows no rider.

**D-5. A withdrawn consent is shown as none in force.** The page says *"None in force"* for a consent the server
holds no record of. The server keeps nothing new so that the page could say more. The consent to health data
keeps its history already, and is shown in full.

**D-6. The owner's own account is not changed here.** Ending its sessions and revoking its devices are refused, and
the page points to the app.

**D-7. What the design settles inside ADR 0130's rules**, written down so that a review can hold the code to it:

- **The next page of a list goes on from an account's id alone.** Sorted by name, the usual way would put a name
  in the address.
- **The account an entry is about** may be named only by an entry about one rider, and only when an account has
  that id. The schema holds the first, and that it looks like an id. Any id the server's own pages accept is allowed, so that
  no account is one whose page cannot be opened.
- **A name a moderator hid from other riders** is shown to the owner as it is.
- **A page about one rider returns to Status by itself after 15 minutes**, and the answer that holds an email
  address after 2. Signing out tells the browser to clear its stored copies.
- **A page about one rider opens only from the admin pages.** A typed address or a bookmark does not open it.
- **Suspending from a page has shorter texts than in the app**: 300 characters for the reason, 800 for the facts and
  300 for each ground, because a form is at most 4 KiB. A longer statement is written in the app.
- **A rider whose device the operator revoked is told in the app's list of account changes.** An app installed
  before that change is not told: it reads the rest of its list as before. If an email address went with the
  device, the line says that a recovery address was removed, and not which.

## Consequences

- Somebody at the owner's session is stopped at 200 riders and has to hold the passkey to go on, whatever they
  restart or sign in to again. An owner at work may be asked once more on a long day.
- A day on which the owner opens the same ten riders over and over also reaches 200. That is accepted: the count
  would otherwise need to keep who was shown.
- The log grows by one line for each page of riders shown. It is limited by the 60 pages a minute of ADR 0130.
- Once an entry names an account, the database cannot be taken back to before the migration that added it, and
  going back to an earlier version means restoring a backup.
- The pull request that builds this may not merge before the maintainer has accepted this ADR and approved the
  words, the two published sentences of D-3 included.

**What would make this wrong**: an owner who is asked for the passkey so often that they stop reading why. The
numbers are in one place in the code, and the log shows how often each was reached.
