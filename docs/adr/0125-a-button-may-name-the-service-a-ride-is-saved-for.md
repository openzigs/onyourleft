# ADR 0125: A button may name the service a ride's file is saved for

- **Status**: **Accepted**, 2026-12-30. The owner asked for the button on 2026-12-29 (option C of
  [#462](https://github.com/openzigs/onyourleft/issues/462), carried by #5064), and on 2026-12-30
  approved its words, its pictures and Strava's name on it as a plain word
- **Date**: 2026-12-29
- **Deciders**: **the owner**, for having the button at all and for its words. The author wrote D-1
  to D-4 to carry #5064 out
- **Issue**: [#5064](https://github.com/openzigs/onyourleft/issues/5064)
- **Number**: **0125**. The three numbering records gave 0123 as the next free number on 2026-12-29,
  and two open pull requests, [#5061](https://github.com/openzigs/onyourleft/pull/5061) and
  [#5065](https://github.com/openzigs/onyourleft/pull/5065), had both taken it. The work on
  [#5060](https://github.com/openzigs/onyourleft/issues/5060) has 0124
- **Supersedes in part**: [ADR 0009](0009-clean-room-posture.md) **L1**, for the words *"or a UI
  label"*, and **R3**, for its list of approved strings, both for Strava alone and only as D-1 says.
  ADR 0009 gains one dated `## Amendments` pointer here ([ADR 0013](0013-adr-amendments.md))
- **Leaves standing**: the rest of L1 (no logo, mark, stylisation, colour or get-up; no product,
  package, directory, file, asset or domain name; no store listing field), R3's four points, L2 to
  L5, and the cost ADR 0009 states, *"There will never be a one-click Strava sync"*
- **Relates to**: [ADR 0004](0004-privacy-and-location.md) E (a copy for a third party is
  trimmed), [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3 (a rider with no instance loses nothing)

## Context

Riders ask how to get a ride onto Strava. The answer today is five steps on two screens: *Export*,
*Files*, a format, a folder, and then finding Strava's upload page. #5064 makes it one press that
saves the ride's file and opens that page in the rider's own browser, where they choose the file.

ADR 0009 allows Strava's name in one place: a sentence about files that matches R3's template. It
rules out a UI label by name, and says that departing from the template *"is a decision, not a
wording preference"*. A button that opens Strava's page cannot say where it goes without the name.
So this is that decision, and not an exception made in passing.

Strava's own brand guidelines were read on 2026-12-29 at `developers.strava.com/guidelines`, last
revised 2025-09-29. They are written for users of its API, which this project is not. They allow
*"truthful, factual references to Strava in plain-text descriptions of your application's features
and benefits"*, and forbid a logo used so that it *"implies your application was developed or
sponsored by Strava"* and the name shown larger than the text around it.

## Decision

### D-1 — What may say the name

Three places, on the button's own row, and nowhere else:

1. the button, which reads *Send to Strava*;
2. the link to the page after a press, *Open Strava's upload page*;
3. the sentences saying what happened and what to do on that page.

They are R3 points 1 to 3 applied: the plain word, in the type of the text around it, no more often
than it is needed, and no claim that the products are connected. *Send* is what the rider does.
*Sync*, *connect*, *link* and *upload* stay out: each says that this app does something it does not.

### D-2 — The non-affiliation sentence comes with it

R3 point 4 holds. The sentence stands under the link in the message a press leaves, naming Strava
alone. It is not beside the button before a press, because the button is in a row of three on a
phone.

### D-3 — An address is opened, and nothing is sent

The app opens one constant address, `https://www.strava.com/upload/select`, in the rider's own
browser, by the rider's own press. Nothing about the ride is in it. The app makes no request to
Strava, holds no key, and reads nothing back, so L4 and ADR 0009's D1 hold as they are written, and
`apps/web/src/privacy/no-network.test.ts` admits what it admitted before.

The file is trimmed by the rider's privacy zones first (ADR 0004 E's third row). ADR 0004 also allows
an *include the full track* choice there; there is none, because *Export* gives a rider their whole
ride.

### D-4 — Nothing says Strava accepts the file

[#138](https://github.com/openzigs/onyourleft/issues/138) is the check that it does, and it has not
been made. No sentence in the app says that it will.

## Consequences

- A rider with no server and no account here gets a ride to Strava in one press, a folder and one
  choice on Strava's page.
- ADR 0009's check for L1, *grep the diff for the name*, now has a third allowed answer: an instance
  of D-1. In source the name is in `apps/web/src/send-ride/`, and no file or directory carries it.
- If Strava moves the page, the button opens a page that is not there until the constant is changed.
  Nothing checks for that: a check would be a request to Strava, which L4 rules out.
- Another service's button is another decision. This one is for Strava alone.

## What would make this wrong

- The owner choosing other words for the button. D-1 then needs a decision that replaces it.
- Strava's guidelines changing to forbid a plain-text reference.
- #138 finding that Strava refuses these files. The button would then promise something useless, and
  should go until that is fixed.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-30** — **[ADR 0127](0127-a-rider-links-strava-once-and-each-finished-ride-uploads.md) supersedes D-1's rule against the words *link* and *upload*, for the
  link's own screens alone, those a rider reads before linking among them, and D-3's *"The app makes no request to Strava, holds no key"*, for a rider
  who has linked** ([#5106](https://github.com/openzigs/onyourleft/issues/5106)). It is accepted for building the link
  against a stand-in. No release offers it, so **D-3 is still true of the app today**. The button *Send to
  Strava*, its words, and D-2 and D-4 are unchanged.
