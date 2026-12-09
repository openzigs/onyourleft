# Breach notification runbook — the project's hosted instance

> **A draft for the owner's approval** ([#3515](https://github.com/openzigs/onyourleft/issues/3515),
> ADR 0105's amendment of 2026-12-04, point 3). It is not legal advice, and no lawyer has read it.

**Last updated: 2026-12-08.**

Who is told what, and by when, when riders' data on the **project's hosted instance** may have
reached somebody it should not have. It starts where the incident runbook
([`vps-runbooks.md` section 2](../self-hosting/vps-runbooks.md#2-incident-the-box-may-be-compromised))
ends: that one contains the box and restores it; this one tells people. Run them side by side: do not
wait for the restore to start the clock below.

## Why this rule applies

The hosted instance keeps riders' heart rate, power and rides, synced from their own devices and
sensors, in a record each rider manages and controls. That makes the project, very probably, a
**vendor of personal health records** under the US Federal Trade Commission's **Health Breach
Notification Rule** (16 CFR part 318, as amended in 2024). The project treats it as one. The rule
counts as a breach **any acquisition of that data without the rider's authorization**, and that
includes an unauthorized **disclosure**, not only an attack: a bug that showed one rider's ride to
another is a breach. Unauthorized access is presumed to be acquisition unless there is reliable
evidence that the data was not acquired.

State breach-notification laws apply as well, by the state each affected rider lives in, and some
have shorter deadlines than the FTC's: **Washington's is 30 days** (RCW 19.255.010), to each affected
Washington resident and, where more than 500 of them are affected, to Washington's Attorney General
in the same 30 days. Read each affected state's law on the day: this list is not complete. Use the shortest
deadline that applies to any affected rider, for all of them.

The beta is not offered in the EU or the UK, so GDPR's 72-hour notice to a supervisory authority does
not apply to it. It comes back if the service is ever offered there (ADR 0105, amendment of
2026-12-04, point 2).

## Who acts

**The project's owner**, who operates the hosted instance, does every step below. Nobody else may
decide that a breach was harmless and need not be notified. No agent session runs on the box once the
first invite is sent ([the hosted deploy rules, section 9](../agents/instance.md#9-no-agent-on-the-box-after-the-first-invite)),
so an agent's part is limited to drafting the notices from what the owner tells it, off the box.

## The clock

**Day 0 is the day the breach is discovered**: the first day anybody running the service knew of it,
or would have known with reasonable diligence. Write the date down at once, in your own private
notes (never in the repository or an issue).

| By | What |
| --- | --- |
| Day 0 | Write down the date. Start the incident runbook. Keep every log, image and message as evidence. |
| Day 3 | Know, as far as you can: what happened and when; which riders; which kinds of data (below); who acquired it, if known. Draft the notice to riders. |
| Day 25 | **Send the notice to riders**, unless law enforcement has asked you in writing to wait (below). Washington's 30 days is the binding limit for a Washington rider; send to every affected rider at once. |
| Day 25 | If **500 or more** riders are affected: **notify the FTC at the same time** as the riders, and **notify prominent media** serving each state where 500 or more affected riders live. |
| Day 60 | The FTC rule's outer limit for all of the above. "Without unreasonable delay" comes first: Day 60 is not a target. |
| 60 days after the year ends | If **fewer than 500** riders were affected: send the FTC the year's log of such breaches. Keep the log as you go. |

**Law enforcement may ask you to wait.** If a law-enforcement official says that a notice would
impede a criminal investigation or damage national security, delay it as they ask, and keep a record
of who asked, when and for how long. Everything else stays on the clock.

**Keep the proof.** You must be able to show that every notice was sent on time, or why it was not:
keep a copy of each notice, when and how it was sent, and to whom (counts and dates only in anything
public).

## What the notice to riders says

In plain language, short, and in this order (16 CFR 318.6):

1. **What happened**: a short description, with the date of the breach and the date it was
   discovered, if known; and who acquired the data, by name if known, or a description if naming them
   would put anyone at risk.
2. **What data**: which kinds — for example rides with their positions and heart rate, notes, an email
   address, a username, recovery addresses, device public keys, AI write-ups, a model key a rider
   stored — and nothing the breach did not touch.
3. **What the rider can do**: for example revoke and reset recovery codes, revoke a hosted model key at
   its provider, sign in again, watch for mail that claims to be from the service.
4. **What we are doing**: to investigate, to limit the harm, to stop it happening again, and any help
   offered.
5. **How to reach us**, by **at least two** of: email, a web page, in the app, or a postal address.
   The contact address on the hosted instance's legal page (`/legal`) is one; a notice in the app or
   a web page in this repository is a second.

Never put a deployment value, a rider's identity or the data itself in a notice or anywhere public
(the hosted deploy rules, section 2).

## How it is sent

- **To each affected rider, by email** to the address on their account: every hosted account has one.
  The rule allows email when it is the way the rider chose to hear from the service, as signing up
  with an address is, and asks that it be **clear and conspicuous**, with the email backed by **one
  more** of a notice in the app or a banner on a web page.
- **A rider with no working address** (a bounce, or an address cleared): if there are **10 or more**
  of them, put the notice on a web page linked from the hosted instance's legal page for **90 days**,
  or in major print or broadcast media where they live, with a toll-free number that works for 90
  days. Fewer than 10: reach them however you reasonably can.
- **Urgent misuse** (somebody may be using the data now): telephone or any other quick means as well,
  as soon as you can.
- **To the FTC**: on its own breach-notification form, on the FTC's website, which asks for the same
  facts as the riders' notice and the counts.
- **To the media** (500 or more in a state): a press release to prominent outlets serving that state,
  with the riders' notice in it.

## A processor's breach

If one of the hosted instance's processors (the host, the backup store, the mail service or the
model service: the privacy policy's section **The project's hosted instance** lists them) tells you of
a breach that reached riders' data, Day 0 is the day it told you, and this runbook applies as if the
breach were the project's.

## Afterwards

- Write up what happened and what changed, with no deployment value in any public text: dates, counts
  and kinds of data only.
- If the cause was a defect in the code, fix it in a pull request like any other, and reference this
  runbook rather than the incident's details.
- Review this runbook: anything that was unclear when it was needed is changed now.
