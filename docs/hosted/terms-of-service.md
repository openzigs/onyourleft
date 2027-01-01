# Terms of service for the project's hosted instance

> **A draft, pending the owner's approval. It is not legal advice, and no lawyer has checked it**:
> the owner ruled on 2026-12-04 that the hosted beta goes ahead without counsel (ADR 0105,
> amendment of 2026-12-04, point 2).

- **Date of this draft**: 2027-01-01.
- **Issue**: [#3515](https://github.com/openzigs/onyourleft/issues/3515), under the hosted-service
  epic [#3504](https://github.com/openzigs/onyourleft/issues/3504). ADR 0105 D-4, D-8 and its
  amendment of 2026-12-04; ADR 0106 and its amendment of the same date.
- **What it is.** The terms of the **project's hosted instance** during its beta. They start from the
  terms of the project's own instance ([`docs/moderation/terms-of-service.md`](../moderation/terms-of-service.md)),
  which stay as they are for that instance, and add what the hosted beta rulings require: **by
  invitation only, adults (18+) only, in the United States only, not offered in the EU or the UK,
  and with no public user content**. Sections 1, 2, 4 and 8 to 12 are new or rewritten; 3, 5, 6
  and 7 follow the project's instance's, narrowed to private rooms.
- **How it is served.** Everything below the line `<!-- terms -->` is what the instance serves at
  `/terms` once its operator points `OYL_INSTANCE_TERMS_FILE` at this file and sets
  `OYL_INSTANCE_TERMS_VERSION` ([`apps/instance/src/terms.ts`](../../apps/instance/src/terms.ts)):
  plain `#` headings, paragraphs, `-` and `1.` lists and `**bold**` only.
  `apps/instance/src/terms.test.ts` reads this file and fails if what it serves breaks those rules.
- **What it leaves out on purpose.**
  - **The paid plan.** Its terms are the separate [terms of sale](terms-of-sale.md), drafted and
    **not published** until the owner records an explicit acceptance of the risk of taking money
    without counsel (ADR 0106, amendment of 2026-12-04). Section 4 says no checkout is open.
  - **Public rooms.** The hosted beta has none (no public user content), so section 2's conditions
    for them are gone.
  - **The EU and UK duties.** The UK Online Safety Act assessments and the EU DSA points stay as
    drafts in [`docs/moderation/`](../moderation/), and come back before registration opens or before
    any rider outside the US is invited. The UK intimate-image rule is kept in section 6 because it
    costs nothing and protects anyone.
- **Open for the owner.**
  1. **Who "we" is.** The owner ruled on 2026-12-08 that **Zylos Labs LLC** is named as the
     operator of the hosted service. The opening paragraph names it, and no person is named.
  2. The governing law is New York's, as on the project's instance (owner, 2026-10-23).
- **Adapted in part** from the [Basecamp open-source policies](https://github.com/basecamp/policies),
  licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): the shape of sections 3
  (account terms), 9 (ending your account) and 11 (no warranty, and the limit on liability). The
  adaptation is the project's, and Basecamp does not endorse it. The attribution is repeated at the
  foot of the served text.

<!-- terms -->

# Terms of service

These are the rules for using this On Your Left server, which Zylos Labs LLC runs for the On Your
Left project ("we", "us" and "the project" in these terms). By signing up you agree to them. They
are short on purpose. If anything here is unclear, write to us (section 12).

## 1. What this server is

- This server keeps a copy of what you sync from the On Your Left app, so that your other devices
  can have it, and runs private rooms and races and the AI features you ask for. It is optional:
  the app works without it, and your rides stay on your own device whatever happens here.
- **It is a beta.** It may change, stop for a while or close. If it closes, we tell you first and
  give you time to take a copy of what it holds (section 9).
- The app and this server's software are free and open source. These terms are about this server,
  not the software.

## 2. Who can use it

- **By invitation only.** You need an invitation from us to sign up.
- **Adults only.** You must be **18 or over**. You confirm it yourself when you sign up.
- **In the United States only.** This server is offered only to people in the United States. **It
  is not offered in the European Union or the United Kingdom**, and you must not sign up from there.
- **You must be a person.** No account may be made by a script or a bot, and each account is one
  rider's.
- **Your consent to health data.** This server keeps your rides, which are consumer health data, only
  with your consent, given separately when you sign up. The Consumer Health Data page says what that
  means, and how to withdraw it.

## 3. Your account

- Your account is your device keys, your username, your email address and your recovery codes. Keep
  your recovery codes somewhere safe, and use an email address only you read: **whoever can read
  mail at that address can sign in to your account**.
- You are responsible for what is done with your account. Tell us at once if you think somebody
  else is using it.
- Nothing you post here is public. What other riders see is only what you share with them: your name
  and your riding in a private room or race you join, and a segment or a time you choose to put on
  this server's boards.

## 4. What is free, and what is not

- **Signing up is free during the beta.** Sync, history and private rooms are free within this
  server's limits. Where this server offers AI, each rider also has 3 free AI write-ups on our key,
  given once, and, where it offers them, some minutes a month of the AI pacer and AI bots on our
  key. Nothing else runs on our key. When the write-ups are used up, you can still use your own AI
  key; when the minutes are, your rides carry on with the app's own pacer and bots.
- **There is no paid plan yet.** No checkout is open, and we will not charge you anything under these
  terms. If a paid plan opens, it comes with its own terms of sale, which you would read and accept
  before paying anything.

## 5. Riding with others

- Rooms on this server are **private**: only riders who have the room's code can join one.
- In a race, the other riders see your name, your power for your weight (watts per kilogram), and how
  far ahead or behind you are. The race's result shows your place, your time and your power for your
  weight, to the riders in that race. If the race's check on power marked you, the result shows the
  mark too. The privacy policy says exactly what is shared.
- **The rider who made a private room can remove you from it.** That is their choice, not a
  moderator's decision, so it comes with no written reasons and no appeal. If you think it was
  abuse, report it (section 6).
- **A race checks power.** If a rider's power goes over what this server accepts as possible for a
  person, the race marks it beside their name, for everybody in the race, and tells the moderator. A
  mark is not a decision. A person looks at it.
- **You can block another rider** from a race's result. From your next ride, neither of you is
  named to the other in a race. The rider is not told. You can undo a block on the Instance screen.

## 6. What you must not do

You must not use this server to share, or to make other riders see, anything that is illegal. That
includes, and is not limited to:

- threats, harassment or stalking of anyone;
- content that encourages or assists terrorism;
- child sexual abuse material, or anything that sexualises a child;
- an intimate image of a person shared without their consent;
- content that incites hatred or violence;
- fraud, or pretending to be somebody you are not in order to deceive.

You must also not:

- use a display name, a room, a segment or a route to abuse another rider;
- cheat in a race, for example with a weight you know is wrong, or a device that reports more power
  than you ride;
- try to get round a moderator's decision, for example with a new account;
- try to get into another rider's account or data, or into this server, or overload it on purpose;
- use AI features to get round your allowance, for example with several accounts.

**Reporting.** Anybody can report content on this server's notice page (`/report`), or report a rider
from a ride in the app. A person decides every report. Child sexual abuse material is reported to the
CyberTipline of the National Center for Missing & Exploited Children (NCMEC), as US law requires. We
take an intimate image down within 48 hours of a report.

## 7. What happens when we act

- We take the smallest step that deals with the problem: we hide one item, hide a display name,
  remove a rider from a room, or suspend an account. Hiding something does not delete it, and your
  rides stay on your device.
- When we restrict your account or something you shared, you can read **why**, on the Instance
  screen of the app, and appeal it there once. We decide appeals within 7 days. Even while your
  account is suspended, you can take a copy of everything this server holds about you, or delete
  your account, from the same screen.
- One person moderates this server. If a matter involves them, they still decide it, but they say so
  in the decision.

## 8. Your data

- The privacy policy says what this server keeps, who can read it and why. **The project runs this
  server and can read what you sync to it**; it reads it only to run the service you asked for, to
  answer your own request, or where the law requires it. It never sells it, never shows it to
  advertisers and never trains an AI model on it. Its owner can look up your account: your name,
  email address, devices, consents, and any reports, appeals and decisions, but not your recorded
  rides. The privacy policy lists what is shown.
- The Consumer Health Data page says how we treat your health data, and how to see it, take it out,
  have it deleted or appeal a refusal.
- You own what you sync. You give us only the permission we need to keep it and run the features you
  use, for as long as you keep it here.

## 9. Ending your account

- **You can leave at any time**: press **Delete my account on this instance** on the Instance
  screen. This server deletes your account and what it holds about you at once, and the copies in
  our own backups within 30 days; the server host's own automatic backup keeps them for the time its
  plan keeps it, as the privacy policy says. Reports about you, decisions about you and your appeals
  stay; the privacy policy says what they hold. Your rides stay on your device.
- **We can suspend or close an account** that breaks these terms (section 7 says how, and how to
  appeal).
- **If we close the server**, we tell every rider by email at least **30 days** before, so that you
  can take a copy of what it holds. Then we delete it.

## 10. When these terms change

The date these terms took effect is shown at the top of this page. When we change them in a way
that matters to you, the Instance screen of the app tells you, with a link to the new terms, until
you mark them as read. If you do not agree to new terms, you can delete your account.

## 11. No warranty, and the limit on what we owe

- This server is a free beta run by a small open-source project. **It is provided as it is, with no
  warranty of any kind**: we do not promise that it will always be available, keep everything, or
  be free of errors. Keep your rides on your device, as the app does.
- **As far as the law allows, we are not liable** for any loss that comes from using this server or
  from not being able to use it, including lost data or lost profit. You keep any protection the law
  where you live gives you and that an agreement cannot take away.
- These terms are governed by the law of the State of New York, United States.

## 12. Contact

Write to the address on the legal page (`/legal`). A person reads every message. Do not put a request
about your own data in a public issue.

Parts of these terms are adapted from the Basecamp open-source policies
(github.com/basecamp/policies), under the CC BY 4.0 licence. Basecamp does not endorse them.
