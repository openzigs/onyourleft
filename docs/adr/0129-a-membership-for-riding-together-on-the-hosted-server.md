# ADR 0129: A membership for riding together on the hosted server, and a higher tier for AI

- **Status**: **Proposed**, 2026-12-30. D-1 records what the maintainer decided that day. Everything
  else is the author's proposal or a question in *What the maintainer has not decided*. Nothing is
  built by this ADR, nothing takes money, and no build issue is opened until it is accepted
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, for the five decisions in D-1, given in conversation and recorded
  in the author's words. **The author** wrote the rest
- **Issue**: [#5116](https://github.com/openzigs/onyourleft/issues/5116), under the hosted-service
  epic [#3504](https://github.com/openzigs/onyourleft/issues/3504)
- **Number**: **0129**. 0127 is claimed by the open pull request
  [#5112](https://github.com/openzigs/onyourleft/pull/5112) and 0128 by
  [#5113](https://github.com/openzigs/onyourleft/pull/5113)
- **Supersedes in part, once accepted** (each then gains one dated `## Amendments` pointer,
  [ADR 0013](0013-adr-amendments.md); none is edited by this proposal). D-12 has the clauses:
  - [ADR 0106](0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md) **D-1.2, D-2,
    D-3, D-4.1, D-4.4** and **D-6.4**: what a fee buys, the prices, and who has which limits. If Q1
    is answered as recommended, also **D-5.3**, for the iOS app alone
  - [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) **D-3.1, D-3.2, D-6.3**
    and **D-6.4**: rooms are no longer free after the beta, and the AI allowance belongs to a tier
  - [ADR 0110](0110-the-ai-pacer-and-ai-bots-on-the-hosted-instances-key.md) **point 1**, on who gets
    the AI pacer's and AI bots' minutes after the beta
- **Relates to**: [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3 and D-7,
  [ADR 0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md) D-2 and D-3, and
  ADR 0128 (Proposed, #5113), whose rides and races are what the membership is for

This is not legal or tax advice. No lawyer has read it.

**Two words used here.** An **account** is a rider signed in to the hosted server. A **member** is an
account with a paid membership or a free month. ADR 0128 uses *member* for the first; D-11 lists that.

## Context

ADR 0106 sold hosted AI write-ups and higher limits for $3 a month or $25 a year, and kept sync,
history and rooms free. On 2026-12-30 the maintainer changed what is sold: riding with others is the
paid part, and AI is a second, higher tier.

Three things already decided still hold, and this ADR does not touch them:

- **No checkout takes money until the maintainer records an acceptance of the risk** of doing so
  without counsel (ADR 0106, amendment of 2026-12-04). This ADR is not that record.
- The hosted server is **by invitation, for adults in the United States**, and has no public user
  content (ADR 0105, same date).
- ADR 0036 D-3: a rider with no server loses nothing. The solo modes, the lap race against bots and
  the solo group ride among them, need no server today and none after this.

### The app stores' rules, read first-hand on 2026-12-30

**Apple**, *App Review Guidelines*, marked last updated 2026-10-16
(<https://developer.apple.com/app-store/review/guidelines/>):

| Rule | What it says | What it means here |
|---|---|---|
| 3.1.1 | To *"unlock features or functionality within your app"*, a subscription included, *"you must use in-app purchase"* | A membership that opens rooms in the app is such a feature |
| 3.1.1(a) | A link to buy elsewhere needs an entitlement, except in *"United States storefront apps"*. In other storefronts neither the app nor its store text may direct customers to buy elsewhere, apart from the entitlements | A link is possible for US riders only |
| 3.1.3 | The listed kinds of app may use other purchase methods, and may tell their users about them *"outside of the app"* | Email and our own pages may state the price |
| 3.1.3(b) | An app on several platforms may open what was bought on the web, *"provided those items are also available as in-app purchases within the app"* | We are this kind. **Web only does not meet the condition** |
| 3.1.3(f) | A free companion to a paid web tool needs no in-app purchase. It names four: *"VoIP, Cloud Storage, Email Services, or Web Hosting"* | **We are none of the four** |
| 3.1.2(a) | *"multiplayer support"* and *"cloud support"* are examples of a proper subscription | The membership could be sold as one |

ADR 0106 had not read 3.1.3(b) and (f), and hoped one of them would allow an iOS app with no purchase
in it. On their words, **neither does**.

**Google**, *Payments* policy
(<https://support.google.com/googleplay/android-developer/answer/9858738>) and Google's own
explanation of it (<https://support.google.com/googleplay/android-developer/answer/10281818>):

- Fitness and game subscriptions, and *"cloud software and services"*, are named as things that need
  Google's billing when they are sold in the app.
- But *"Google Play allows any app to be consumption-only, even if it is part of a paid service"*, its
  example being a user who logs in and uses what was *"paid for somewhere else"*. **So selling on the
  web only is allowed on Android**, with nothing sold in the app.
- An app may not lead to another way to pay. The policy names sign-up flows, and the explanation says an
  account page may be linked only if it *"does not eventually lead to an alternate payment method"*.
- If the store listing mentions a feature that needs payment, it must say so.

### What selling costs, read or re-read on 2026-12-30

Paddle's public price is unchanged: **5% + 50¢** a checkout, no monthly fee
(<https://www.paddle.com/pricing>). The Stripe rows use ADR 0106's rates of 2026-11-29, not re-read.
Apple's 15% is its Small Business Program's (<https://developer.apple.com/app-store/small-business-program/>).
Google's 10% + 5% for a subscription, and its 10% on one bought within 24 hours of a US link out of the
app, are from Google's pages
([fees](https://support.google.com/googleplay/android-developer/answer/112622),
[links](https://support.google.com/googleplay/android-developer/answer/16470497)).

| Fee on one charge | $4 a month | $35 a year | $7 a month | $60 a year |
|---|---|---|---|---|
| **Paddle**, 5% + $0.50 | $0.70 (17.5%) | $2.25 (6.4%) | $0.85 (12.1%) | $3.50 (5.8%) |
| Stripe Payments and Billing, 3.6% + $0.30; the project files the tax | $0.44 (11.1%) | $1.56 (4.5%) | $0.55 (7.9%) | $2.46 (4.1%) |
| Stripe Managed Payments, 7.1% + $0.30 | $0.58 (14.6%) | $2.79 (8.0%) | $0.80 (11.4%) | $4.56 (7.6%) |
| Apple in-app purchase, 15% | $0.60 | $5.25 | $1.05 | $9.00 |
| Google Play billing in the US, 15% | $0.60 | $5.25 | $1.05 | $9.00 |
| Google link out in the US, 10%, with Paddle | $1.10 | $5.75 | $1.55 | $9.50 |

### What others charge, read on 2026-12-30 unless marked

| App | Price | Riding with others |
|---|---|---|
| **MyWhoosh** | Its App Store page calls it *"free-to-use"*, and lists in-app purchases of gems and a gift subscription (<https://apps.apple.com/us/app/mywhoosh/id1498889644>) | Its events are part of the app. That they need no payment is from reviews, not from its own page |
| **Rouvy** | From $19.99 a month or $179.99 a year; without paying, 20 km a month (<https://rouvy.com/pricing>) | Its page leaves events out of the free version |
| **Zwift** | $19.99 a month or $199.99 a year; Zwift Plus $29.99 or $299.99; tax added (<https://support.zwift.com/en_us/pricing-and-billing-faq-HygeG0ybH7>) | Included |
| **TrainingPeaks Virtual** | Part of Premium: $19.95 a month or $134.99 a year (<https://www.trainingpeaks.com/pricing/for-athletes/>) | Included |

**Plainly: $4 is about a fifth of what the paid apps cost a month, and it is not cheaper than free.** A
rider who wants organised races for nothing is better served by MyWhoosh. What this project offers instead
is solo riding with no account, the rider's own routes, open code, and a server anybody may run. The risk is a small community that a price keeps small. D-3 and D-5 are written for that.

## Decision

### D-1 — What the maintainer decided

On the project's own hosted server:

1. **Everybody in the beta test pays nothing, for everything, while the test lasts.**
2. **After it, group rides, races, results and comparing with others need the server and a paid
   membership**: **$4 a month or $35 a year**, US dollars, tax included.
3. **AI write-ups are a separate, higher tier, with the membership included**, at **about** $7 a month or
   $60 a year. **The price is set only after the cost on the model host is measured** (#3516).
4. **A new member's first month is free.**
5. **Riding alone stays free with no account.** Somebody who runs their own server pays the project
   nothing for anything on it. The code stays free.

*Everything* in point 1 is about money. The beta's allowances and its spend ceiling still bind.

**Everything below is the author's proposal**, and the points marked Q are for the maintainer.

### D-2 — It is still a fee for service, and what that rests on

ADR 0106 D-1 stands: every line is public, and there is no separate paid build. Its test in D-1.3 was
that a feature existing *only* on the hosted server and *only* for payers would be sponsorware, which
ADR 0057 D-3.3 forbids. Rooms, races, results and comparing are all in `apps/instance`, and work in full
on a server a rider or a friend runs. **So the test passes, by self-hosting alone.** That is narrower
than before: a rider who does not know somebody with a server now has no unpaid way to ride with others.
If any part ever works only on the hosted server, this ADR is wrong.

### D-3 — What each kind of rider has

| | No account | Account, no membership (Q2) | Member | Member with AI |
|---|---|---|---|---|
| Riding alone, recording, import and export | Yes | Yes | Yes | Yes |
| Sync and backup of rides, history | | Yes | Yes | Yes |
| Export everything, delete everything | On the device | Yes | Yes | Yes |
| See *Upcoming* | | Yes, with no *Join* | Yes | Yes |
| Group rides and races, planning one | | Only as a member's guest (D-5) | Yes | Yes |
| New results, comparing with others | | No. Keeps and reads their own old results | Yes | Yes |
| AI write-ups on the project's key | | 3, once (Q5) | The same 3, once | A monthly allowance (D-8) |
| AI write-ups on the rider's own key | | Yes | Yes | Yes |

**Sync stays free because it is what lets a rider leave.** Were it paid, a lapsed member's rides would be
held behind a fee. It is also cheap: at the 173 KB an hour ADR 0105 assumes, a rider's 48 hours in a
year are 8 MB. Seeing *Upcoming* costs nothing and is how somebody learns there is a ride tonight.

**No paid storage** (Q6). ADR 0106 sold *higher limits*. At that same figure 2 GB holds about 11,600
hours, so more of it would be a charge for nothing. Every account gets the same 2 GB and the same limit
on rides synced a month. *Higher limits* goes from what is sold.

### D-4 — When a membership ends

1. **A lapsed member becomes an account with no membership.** Every synced ride, their own results and
   their write-ups stay. They can read, export and delete all of it, at any time, for nothing. The
   device keeps its own copy, as always (ADR 0036 D-3).
2. **They lose** joining and planning, new results, comparing, and the AI allowance.
3. **Sharing pauses both ways.** If they shared race times (ADR 0128 D-14), nobody sees theirs and they
   see nobody's. It does not restart by itself: a returning member is asked. They can still turn it off
   or delete a result while it is paused.
4. **A payment that fails** keeps the membership through the provider's retries (ADR 0106 D-6.5).
5. **Deleting the account cancels the membership first**, at the provider, then erases. If that
   cancellation cannot be made, the rider is told, the deletion still happens, and the cancellation is
   tried again from a record that holds only the provider's reference.

**A ride under way is never stopped** (Q4). The membership is read **when a rider presses *Join*** and at
no other time in a ride. So:

- a membership that ends mid-ride changes nothing until that rider leaves. A dropped connection that
  comes back, and joining the same ride again while it runs, count as the same ride. The result is kept;
- in an always-on ride, which has no end, this holds until they leave it;
- nothing from a payment closes a room, ends a connection or empties a seat, and a member's room goes on
  for everybody in it;
- a ride planned while its planner was a member still takes place;
- **no payment state has any path to a trainer.**

If the server cannot read a membership at *Join*, it lets the rider in. Somebody who paid is not shut out
by our fault.

### D-5 — Friends in a private room

**A member may bring up to 4 guests at a time into their own private room or a ride they planned** (Q3).
A guest needs an account, and to be 18 or over, and pays nothing.

- Guests ride and race there like anybody else, and see that race's finish order for as long as the riders
  in it can (ADR 0128 proposes 7 days). *My results*, comparing and *Upcoming* rides are for members.
- The places are the room maker's, and members in the room do not use them up. The fifth guest is told
  that the room has no guest place left.

**Why.** In a small community the usual case is one keen rider with three friends who would not each buy
something to try it once. If everybody must pay, that ride does not happen, and nobody sees what a
membership is for. A guest costs almost nothing to serve. **Why a limit:** with none, one membership
serves a whole club. *Instead*: members only, which is simpler to build and to explain; or any number.

This is an exception to D-1.2, so it needs the maintainer's word.

### D-6 — How the beta ends

1. **At least 60 days' notice**, by email and in the app, with the date and what changes. The email and
   the server's own pages give the price. **The app gives no price and no link.**
2. **No card is taken during the beta**, and no checkout is open in it.
3. **Nobody becomes a member without choosing to.** On the day, each beta account becomes an account with
   no membership. Nothing is deleted.
4. **Each beta rider still gets the free month**, whenever they choose to start it. The beta does not use
   it up.
5. The beta cannot end this way until the maintainer has recorded the risk acceptance, the terms of sale
   are published and D-9 is settled for iOS. Until then it goes on, free.

### D-7 — The free month needs no card

**Recommended** (Q7): the server gives it, and the payment provider is not involved.

- The rider starts it, in the app or on the account page, once. It is one calendar month, and **ends by
  itself**: nothing is charged and no reminder is needed to avoid a charge. A mail 7 days before says when
  it ends.
- It is the membership without AI, which has its own 3 free write-ups.
- Once for each person, by the confirmed email address, as the free write-ups are (ADR 0106, amendment of
  2026-12-10). This is a second count beside the same fingerprint, so the privacy policy changes first.
- A rider who pays during it is charged when the month ends, not before.

| | Kind to the rider | Works |
|---|---|---|
| **The server gives it** | No card, no surprise charge, and the provider learns nothing | Needs a small state of its own. Some riders will not come back to pay |
| The provider's trial with no card | No card, but the provider gets the email address | Paddle documents it and calls it *"public early access"*, with the dashboard, portal and email parts *"still to come"* (<https://developer.paddle.com/build/trials/cardless-trials/>) |
| A card first, then a charge | The rider must remember to cancel | Zwift does it. It may bring in more payers, some of them by accident |

### D-8 — The AI tier

1. **It is sold only when it can be priced.** #3516 measures the cost of a write-up and of a riding hour
   of the AI pacer and AI bots. The maintainer then sets the price and the allowances together. Until
   then the membership can open without it.
2. **What it may cost.** By the year the tier leaves $21.90 more than the membership does (D-10), or
   **$1.82 a month**. By the month it leaves $2.63 more. So **a rider who uses every allowance should cost
   no more than $1.80 a month**, or the price or the allowance changes.
3. **Allowances proposed**, all to be set from the measurement:

   | | Amount | Cost at today's estimates, **not measured** |
   |---|---|---|
   | Write-ups | 30 a month (ADR 0105 D-6.4, kept) | $0.06, or $0.18 if each used its whole token limit |
   | AI pacer and AI bots | Minutes, none until measured. **Who gets them after the beta is Q8**; recommended: this tier | $0.10 to $0.20 a riding hour, so $1.62 buys 8 to 16 hours |
   | Re-plans on the project's key, fit checks | None, as today | |

4. **What has been sold must be deliverable.** The beta's ceiling of $20 a month covers hosting too. With
   about $10 of hosting it leaves $10, which is **5 riders** using $1.80 each. So before the tier opens
   the ceiling is raised by a ruling (Q9), and the checkout for it closes when the riders who hold it,
   using everything, would pass what is left. A paying rider is not refused in week three because others
   used the money.

### D-9 — The app stores

**Android: web only, as ADR 0106 D-5.3 has it.** Google's own page allows it. Nothing to enrol in and no
fee. Two consequences are easy to miss:

- **The app must not link to the account page**, because that page leads to a checkout.
- **Nor may any page the app opens.** The privacy policy, the terms and the pages #5114 gives a shared
  header must carry no link to it.

**iOS: this must be settled before an iOS app that reaches the hosted server is submitted** (Q1; it was
ADR 0106's Q5). A membership used in the app makes it sharper than write-ups did.

| Option | What it costs | On Apple's written rules |
|---|---|---|
| **A. Web only**, nothing in the app | No commission, nothing to build | **Not allowed as written**: 3.1.1 applies, and neither 3.1.3(b) nor (f) lets us out. A reviewer might pass it, and might reject a later update after people have paid |
| **B. In-app purchase on iOS, beside the web** | 15%, so $0.60 of $4 and $5.25 of $35, in place of Paddle's fee. A second way to become a member, with its own checks, renewals and refunds. A price screen in the iOS app | Meets 3.1.3(b) |
| **C. A link for US riders** | Apple's commission on it was none when ADR 0106 was written, under appeal; not re-read. The app must know its storefront | The link is allowed. **The words do not say it replaces in-app purchase**, so it adds to B |
| **D. No rides with others in the iOS app** | No fee. A member finds that part missing on an iPhone | Nothing to unlock. Today's position: iOS hides the server ([#1773](https://github.com/openzigs/onyourleft/issues/1773)) |

**Recommended: B, and D for as long as B is not built. Not A.** So once memberships are sold, the iOS app
has no rides with others until it has in-app purchase. During the beta nothing is sold, so the author
reads 3.1.1 as having nothing to act on, and an iOS build that reaches the server could be submitted then,
**once** the maintainer has chosen, with review notes that say the test is free and what comes after it.
B needs an ADR of its own, because it puts a price in an app for the first time, and it answers:

- a membership bought from Apple is cancelled and refunded by Apple. We cannot cancel it when an account
  is deleted, so the app must say so and show where to do it;
- nobody should pay twice, so the app offers no purchase to a rider who is already a member;
- the free month comes from the server on every platform, with no trial of Apple's beside it.

### D-10 — What each plan leaves

The price, less US sales tax inside it, less Paddle's fee. **Assumed**: 8% tax, a round figure, since rates
differ by state and some states do not tax this; and Paddle's 5% taken on the whole price, tax included.

| Plan | Price | Less tax at 8% | Less Paddle | Left each charge | Left each year |
|---|---|---|---|---|---|
| Membership, monthly | $4.00 | $3.70 | $0.70 | $3.00 | **$36.04** |
| Membership, yearly | $35.00 | $32.41 | $2.25 | $30.16 | **$30.16** |
| With AI, monthly | $7.00 | $6.48 | $0.85 | $5.63 | **$67.58**, before AI costs |
| With AI, yearly | $60.00 | $55.56 | $3.50 | $52.06 | **$52.06**, before AI costs |

With no tax they are $39.60, $32.75, $73.80 and $56.50. At a 20% VAT, if the service is ever offered
outside the US, $31.60, $26.92, $59.80 and $46.50. The free month takes one of the twelve from a monthly
member's first year, which then leaves $33.04.

- **The beta's bill, about $10 a month, is $120 a year: 4 yearly members** (120 / 30.16 = 3.98).
- **The whole $20 ceiling is $240: 8 yearly members**, or 7 monthly.
- ADR 0105's $23 a month at 1,000 riders is $276: 10 yearly members, or 8 monthly.

So it takes very few members to pay for the machine. It does not pay for anybody's time, and the free
accounts are carried by the members.

**The yearly plan costs less** because it is one fee and not twelve: $2.25 a year against $8.40. A yearly
member saves $13 and leaves the project about $6 less.

### D-11 — What changes in work already planned

**[#3517](https://github.com/openzigs/onyourleft/issues/3517)** (the entitlement and account page):

- the entitlement gains a **tier** (`membership` or `membership-ai`) and a **source** (`free-month` or
  `paid`, with room for a store). Its states stand;
- it is read at three places: *Join* and planning, the comparing reads, and the AI allowance. Never during
  a ride (D-4). Tests: a membership that ends mid-ride closes no seat; a rider without one is refused;
- a guest place on a member's private room (D-5);
- the free month and its count by address (D-7);
- *"3 free write-ups … then a paid plan's 30 a month"* becomes the AI tier's. The free-write-up part was
  already moved to #3512 and #3513;
- a lapsed plan keeps results and pauses sharing. *Lowers limits* now means D-3's table;
- the app has **no link to the account page**, and neither has any page the app opens (D-9);
- off unless configured: a self-hosted server reads every rider as having everything (ADR 0106 D-7).

**[#3518](https://github.com/openzigs/onyourleft/issues/3518)**: four products, or two until D-8, at the new
prices, and changing between tiers. Paddle's refund policy says sales are not refundable except by law or
at its discretion (<https://www.paddle.com/legal/refund-policy>). **Get its written word that it will
honour our 14 days before the terms of sale promise them.**

**[#3519](https://github.com/openzigs/onyourleft/issues/3519)** (the cost model): its revenue table is
$4, $35, about $7 and about $60, not $3 and $25, with D-10's payer counts. It needs the tax assumption
as an `inferred` input, a 15% store row, the free month, and D-8's $1.80 line. The AI rows wait on #3516.

**ADR 0128's plan** (#5113; it is Proposed, so its own pull request changes, not this one):

- its word *member* becomes *a rider with an account* wherever it means that, D-2 and D-13 above all;
- D-2.2, D-2.3 and Q3: *Join*, *I'm in* and planning also need a membership, **where the server is set
  to ask for one**. The list and an event's page do not, and are read by any account;
- D-3.8: *Home*'s card shows to an account with no membership, and its bright button is not *Join*;
- D-5 and D-14: new results and both comparing reads need one, and both are refused for a lapsed member.
  Reading, exporting and deleting one's own old results never do;
- D-8: planning is for members, guests join by code, and a ride outlives its planner's membership;
- D-13 needs the sentences in D-13 below;
- build issues 1b, 1c, 1e, 1e2 and the results and comparing ones each gain the check and its test. **The
  first part can ship in the beta with the check absent**, since everybody has everything until it ends.

### D-12 — Earlier decisions, clause by clause

| Clause | What happens |
|---|---|
| **0106** D-1.1, D-1.3, D-1.4 | Stand (D-2) |
| **0106** D-1.2 | **Superseded in part**: the fee now also buys riding with others on the project's server. The unpaid path for that is a server of one's own |
| **0106** D-2 | **Superseded**, except the 3 free write-ups and the rider's own key |
| **0106** D-3 | **Superseded**: the prices, the plans and the arithmetic. Kept: yearly below twelve months, tax included |
| **0106** D-4.1, D-4.4 | **Superseded in part**: a tier and a source are added, and it is read in the three places of D-11 |
| **0106** D-4.2, D-4.3, D-5.1, D-5.2 | Stand: the signed webhook, the opaque reference, the account page with no ride data, Paddle |
| **0106** D-5.3, Q5 | Stands on Android. On iOS it is Q1 |
| **0106** D-6.1 to D-6.3, D-6.5 | Stand: cancel at any time, a refund within 14 days, a reminder before a yearly renewal |
| **0106** D-6.4 | **Superseded in part**: what a lapsed account has is D-3. Kept: no data is lost |
| **0106** D-7, D-8 | Stand |
| **0106** amendments | Stand: no checkout before the risk acceptance, US only, the address fingerprint |
| **0105** D-3.1, D-3.2 | **Superseded in part**: rooms are free in the beta and for guests only |
| **0105** D-6.3, D-6.4 | **Superseded in part**: *a paying rider* is a member with AI |
| **0110** point 1 | **Superseded in part**, if Q8 is answered as recommended: after the beta the minutes are the AI tier's |
| **0036** D-3, D-7; **0057** D-2, D-3 | Stand, unchanged |

### D-13 — Public sentences that become untrue

**None is changed by this ADR.** Each changes in the step that makes it untrue: the day the beta ends, or
an iOS release that reaches the server.

| Where | Now | Proposed |
|---|---|---|
| `README.md:26` | *"no subscription and no account"* | *"riding alone needs no subscription and no account"* |
| `README.md:27` to 29 | An instance is optional, and on one you can ride with friends and get AI features | Add: *"On a server you run, all of it is free. On the project's own server, riding with others needs a membership."* |
| `README.md:302` | *"“Free” means free to you."* | *"The app, the code and riding alone are free to you, and so is everything on a server you run."* |
| `apps/mobile/APP_STORE.md:67` | *"There is no account to make and no subscription."* | *"Riding alone needs no account and no subscription. Group rides and races on the project's server need a membership."* |
| `APP_STORE.md:115`, `:119` (review notes) | No account, no sign-in anywhere | Rewritten with a test account that is a member (guideline 2.1) |
| `apps/mobile/RELEASE.md:1192` | *"free, no in-app purchases"* | *"free, with in-app purchases"*, under option B |
| The Google Play listing, whose text is not in this repository | To be read on the day | Say which features need payment, as the policy asks |
| `docs/privacy-policy.md:97` to 105 | The key is used *"for a paying rider's write-ups"*, and some minutes of the pacer and bots | *"for the write-ups, and the minutes of the AI pacer and AI bots, of a member with AI"* |
| `privacy-policy.md:596` | *"a new account's 3 free write-ups … and a monthly allowance of minutes"* | *"3 free write-ups for each account, once, and the monthly allowance of a member with AI"* |
| `privacy-policy.md:531` to 534, `:646` to 653 | The fingerprint counts free write-ups | Add: *"and whether it has had its free month"* |
| `privacy-policy.md:634` | Paddle: *"no checkout is open"* | *"sells the membership: a payer's email address, payment details and country, and an opaque reference; never a ride"* |
| `docs/delete-your-account.md:57` to 61 | The fingerprint, as above | The same addition, and *"Deleting your account also cancels your membership."* Under option B: *"If you bought it from Apple, cancel it with Apple too."* |
| `docs/hosted/consumer-health-data.md:69`, `:117` | *"3 free write-ups, given once"*; Paddle *"is not in use"* | The privacy policy's words |
| `docs/hosted/terms-of-service.md` section 4 | *"Sync, history and private rooms are free"*; *"There is no paid plan yet."* | *"An account is free: sync, history, export and deletion. Riding with others needs a membership, or an invitation from a member. AI on our key is a higher tier. The terms of sale have the prices."* |
| `terms-of-service.md` section 11 | *"This server is a free beta"* | *"This server is run by a small open-source project."* |
| `docs/hosted/terms-of-sale.md` sections 2, 3 and 6 (never published) | Paying buys AI and *"higher limits"*, *"not a feature"*; $3 and $25; *"drops to the free limits"* | *"Paying buys riding with others on this server, and in the higher tier AI on our key. All of it is free on a server you run yourself."* D-1's prices, D-7's month, and D-4's words on what is kept |
| `docs/operating-an-instance.md:672`, `:722` | *"a paying rider's write-ups"*, and that nobody holds the entitlement | *"a member with AI's"* |
| `docs/hosted/processing-agreements.md:24` | Paddle's agreement is not needed yet | In place before the first charge |
| `apps/instance/src/errors.ts:226` | Free write-ups once, *"and a monthly allowance starts again next month"* | True as it stands. Read again when the tier is built |
| [#5114](https://github.com/openzigs/onyourleft/issues/5114)'s page, not yet built | Its issue has it say there is nothing to pay **during the test**, and never that this will stay | True until the beta ends. Then: *"An account is free. Riding with others needs a membership."* Still no price there while the app can open it (D-9) |
| [#3504](https://github.com/openzigs/onyourleft/issues/3504)'s text | *"Sync, history and rooms are free within limits"* | *"Sync and history are free; riding with others is for members after the beta"* |

**Still true**: *"The app is free, on the App Store and on Google Play"* (`store-links.tsx:19`), that files
move in and out with *"no account, no paid tier"* (`TransferView.tsx:587`), and About's *"You need no
account and no server"* (`AboutView.tsx:158`). The project's website is not in this repository and needs
the same reading.

**New words in the app**, for approval, on Android and with no price or link:

- *Riding with others on this server is for members.* · *You can still ride everything on this device.*
- *You can join a member’s private ride with their code.* · *This room has no guest place left.*
- *Your first month is free. No card is needed, and it ends by itself.* · *Start your free month* ·
  *Your free month ends on {date}. Nothing will be charged.*
- *Your membership has ended. Your rides and results are still here, and you can export or delete them.*
- *Sharing is paused while you are not a member. Nobody sees your times.*

## Consequences

**What this gives.** The price is for the thing that needs the server. Riding alone and one's own data are
never behind it. Very few members pay for the machine.

**What it costs.** Three kinds of rider to explain instead of one. A membership check in the room, results
and comparing code. A seller's duties, as ADR 0106 said. On iOS either a second payment system or no rides
with others. **And fewer riders**: a price on group rides, beside a free competitor, may leave them
empty. The guests, the free month and an open *Upcoming* list are the answer to that, and may not be
enough.

**Proposed build issues**, not opened. Sizes are story points.

| | Issue | Points | Waits for |
|---|---|---|---|
| a | The entitlement's tier and source, and one function that answers *may this rider join* (in #3517) | 5 | This ADR |
| b | The check at *Join*, planning, results and comparing, with the never-mid-ride tests | 3 | a, and ADR 0128's first part |
| c | Guest places | 3 | b |
| d | The free month, and its count by address | 3 | a |
| e | What a rider without a membership sees in the app | 3 | b, and D-13's words |
| f | The end of the beta: the notice, and the switch from *everybody has everything* | 3 | a to e |
| g | The AI tier's allowances and its closed-when-full checkout | 3 | #3516, Q8, Q9 |
| h | The public texts of D-13 | 3 | The date the beta ends |
| i | An ADR for in-app purchase on iOS, then its build | 2, then 8 | Q1 |

## What the maintainer has not decided

| | Question | Recommended | Instead |
|---|---|---|---|
| **Q1** | What does the iOS app do? **Settled before an iOS app that reaches the hosted server is submitted** | **In-app purchase beside the web (B). Once memberships are sold, no rides with others on iOS until that is built (D)** | Web only and hope; or never on iOS |
| **Q2** | What does an account with no membership keep? | **Sync, backup, history, export, delete, and seeing *Upcoming*** | Export and delete only |
| **Q3** | Friends in a member's private room? | **Yes, up to 4 guests at a time, free** | Members only; or no limit |
| **Q4** | A membership that ends mid-ride? | **The ride goes on, to its end** | None: the author advises against any other |
| **Q5** | The 3 free write-ups? | **Keep them, once for each account, member or not** | Only in the AI tier |
| **Q6** | Sell more storage? | **No. Everybody gets the same 2 GB** | A higher limit for members |
| **Q7** | Does the free month need a card? | **No. The server gives it and it ends by itself** | Paddle's trial with no card, once finished; or a card first |
| **Q8** | The AI pacer's and AI bots' minutes after the beta? | **In the AI tier, set from the measurement** | Some for every member |
| **Q9** | The monthly spend ceiling once memberships are sold? | **Keep $20 until the AI tier opens, then raise it by a ruling to what the sold allowances need** | ADR 0105's $50 at once |
| **Q10** | How long is the notice that ends the beta? | **60 days** | 30, or 90 |
| **Q11** | The words in D-13? | **Approve as written** | Changes |

Donations (ADR 0106 Q7) stay as they were: not decided, and none recommended.

## What could not be confirmed

- **How Apple's reviewers apply 3.1.1 and 3.1.3(b)** to an app that only signs in, on the US storefront
  above all. The words are clear and practice may differ. Apple can be asked before a submission.
- Whether Apple takes a commission on a US link today, and what became of the appeal. The guidelines page
  does not say.
- Whether either store minds the free month being started inside the app. Nothing is bought, so the
  author expects not.
- Whether Google counts a sentence like *for members* as leading a rider to pay. Its page allows plainer
  ones than that, without a link.
- Whether Paddle takes its 5% on the tax too, keeps its fee on a refund, or will accept the project as a
  seller.
- That every MyWhoosh event is free, from MyWhoosh itself.
- The rate of US sales tax a given rider pays, and any figure for how many riders would pay.
- Every AI cost here. #3516 is the measurement.

## What would make this ADR wrong

- **A rider cannot get their data out, or delete it, without paying.** Then D-4 is broken.
- **A payment state ends a ride.** Then D-4 is broken, and it is a safety matter too.
- **Something works only on the hosted server.** Then it is sponsorware (D-2).
- The measured AI cost is over D-8's line at every allowance worth having. Then the tier is dropped or
  priced again.
- Rooms stand empty after the beta. Then the price is on the wrong thing.
