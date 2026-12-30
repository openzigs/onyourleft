# ADR 0129: A membership for riding together on the hosted server, and a higher tier for AI

- **Status**: **Accepted**, 2026-12-30, by the maintainer, **but for the words in D-13**. What was accepted,
  what is open and when each part takes effect is under *What was accepted*. Nothing is built by this ADR,
  nothing takes money, and nothing changes for anybody while the beta runs
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, for the six decisions in D-1, and for the answers to Q1 to Q10 and Q12, each
  as recommended. Both were given in conversation, so they are recorded here in the author's words. **The
  author** wrote the rest, which was accepted with them
- **Issue**: [#5116](https://github.com/openzigs/onyourleft/issues/5116), under the hosted-service
  epic [#3504](https://github.com/openzigs/onyourleft/issues/3504)
- **Number**: **0129**. 0127 is [ADR 0127](0127-a-rider-links-strava-once-and-each-finished-ride-uploads.md),
  and 0128 is [ADR 0128](0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md)
- **Supersedes in part**, from the day the beta ends (each has one dated `## Amendments` pointer,
  [ADR 0013](0013-adr-amendments.md); no body is edited). D-12 has the clauses:
  - [ADR 0106](0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md) **D-1.2, D-1.4,
    D-2, D-3, D-4.1, D-4.4, D-5.3** and **D-6.4**: what a fee buys, what a rider who never pays keeps,
    the prices, who has which limits, and what the app may say. The iOS app
    is to sell too, later, and the ADR for that supersedes the rest of **D-5.3** for iOS
  - [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) **D-3.1, D-3.2, D-3.3,
    D-6.3** and **D-6.4**: rooms are no longer free after the beta, the AI allowance belongs to a tier,
    and a paying rider gets no more storage
  - [ADR 0110](0110-the-ai-pacer-and-ai-bots-on-the-hosted-instances-key.md) **point 1**, on who gets
    the AI pacer's and AI bots' minutes after the beta
- **Relates to**: [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3 and D-7,
  [ADR 0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md) D-2 and D-3, and
  [ADR 0128](0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md)
  (Accepted, 2026-12-30), whose rides and races are what the membership is for

This is not legal or tax advice. No lawyer has read it.

**Two words used here.** An **account** is a rider signed in to the hosted server. A **member** is an
account with a paid membership or a free month. ADR 0128 uses both words the same way. **On a server that
asks for no membership, every rider with an account counts as a member.** That is every self-hosted server,
unless its operator sets it otherwise, and the hosted server while the beta runs. So wherever this ADR or
ADR 0128 gives something to a member alone, a saved result among them (D-16.1 there), each of those riders
may have it, under the same switches as a member.

## What was accepted, and what is still open

**Accepted by the maintainer on 2026-12-30**, for the project's own hosted server:

- the six decisions in D-1, and the plan built on them in D-2 to D-12;
- **iOS** (Q1): **the membership is to be sold in the iOS app as well as on the web, later**. Until that is
  built, what a fee buys is left out of the iOS app. In D-9's table this is option B, in-app purchase beside the
  web, and it is not option A, the web only. As option B has it, the AI tier works there only once it is sold
  there too;
- **an account with no membership** keeps sync, backup, history, export and deletion, and sees *Upcoming* (Q2);
- **guests** (Q3): 4 at a time in a member's private room, free. The number is a setting;
- **a ride under way goes on to its end**, and the trainer is never disturbed; coming back after more than 10
  minutes away is checked again (Q4);
- **3 AI write-ups**, once for each account (Q5), and **2 GB for everybody** (Q6);
- **the free month needs no card** (Q7);
- **the AI pacer and AI bots** belong to the AI tier after the beta (Q8);
- **the ceiling stays at $20 a month** until the AI tier opens (Q9);
- **60 days' notice** before the beta ends (Q10);
- **race times already shared stay** when a membership ends, and the rider can stop sharing at any moment (Q12).

**Settled by this ADR after the answers were given**, and not part of them: the check on a return when the last
one is over 24 hours old, and on a *Join* to a different ride (D-4). It is the author's detail. It closes a gap
in the 10 minutes and changes nothing that was answered.

**Still open.** None of these follows from the acceptance:

| | What waits for it |
|---|---|
| **Q11, the words in D-13** | Every sentence there is a draft. None is published, mailed or shown in an app |
| **The final text of the AI consent** | The AI tier. It is put to the maintainer when the tier is built |
| **The price and the allowances of the AI tier** | The AI tier. They are set after #3516 measures the cost, and so is the new ceiling |
| **Accepting the risk of taking money without counsel** (ADR 0106, amendment of 2026-12-04) | Any checkout |
| **Opening a checkout**, and the terms of sale | The end of the beta. It is a decision of its own |
| **The date the beta ends** | The notice of 60 days |
| **The ADR for selling in the iOS app** | Any price or purchase in that app |

**When it takes effect.** For the beta, nothing changes: everybody on the hosted server has everything it offers
them today, for nothing. The parts of earlier ADRs that this one supersedes stay true until the day the beta
ends. What is built before then is built switched off. **D-1.6 stands for the iOS app too, until the ADR for
selling there is accepted.** A self-hosted server never changes.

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
| 3.1.1 | To *"unlock features or functionality within your app"*, a subscription included, *"you must use in-app purchase"* | **Everything a fee buys and the app then does is such a feature**: rides with others, new results, comparing, and the AI tier |
| 3.1.1(a) | A link to buy elsewhere needs an entitlement, except in *"United States storefront apps"*. In other storefronts neither the app nor its store text may direct customers to buy elsewhere, apart from the entitlements | Without an entitlement, a link is possible for US riders only |
| 3.1.3 | The listed kinds of app may use other purchase methods, and may tell their users about them *"outside of the app"* | Email and our own pages may state the price |
| 3.1.3(b) | An app on several platforms may open what was bought on the web, *"provided those items are also available as in-app purchases within the app"* | We are this kind. **Web only does not meet the condition** |
| 3.1.3(f) | A free companion to a paid web tool needs no in-app purchase. It names four: *"VoIP, Cloud Storage, Email Services, or Web Hosting"* | **We are none of the four** |
| 3.1.2(a) | *"multiplayer support"* and *"cloud support"* are examples of a proper subscription | The membership could be sold as one |

ADR 0106 had not read 3.1.3(b) and (f), and hoped that one of them would let the iOS app open what was bought
on the web with no purchase in the app. On their words, **neither does**. An iOS app that opens nothing that was
bought is another matter: ours has nothing to buy, and is in the store.

**Google**, *Payments* policy
(<https://support.google.com/googleplay/android-developer/answer/9858738>) and Google's own
explanation of it (<https://support.google.com/googleplay/android-developer/answer/10281818>):

- Fitness and game subscriptions, and *"cloud software and services"*, are named as things that need
  Google's billing when they are sold in the app.
- But *"Google Play allows any app to be consumption-only, even if it is part of a paid service"*, its
  example being a user who logs in and uses what was *"paid for somewhere else"*. **So selling on the
  web only is allowed on Android**, with nothing sold in the app.
- An app may not lead to another way to pay, unless the developer has enrolled in one of the programmes of
  the policy's sections 8 and 9, which allow other billing or links in some countries for a fee. The
  policy names sign-up flows, and the explanation says an account page may be linked only if it *"does not
  eventually lead to an alternate payment method"*.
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
is solo riding with no account, the rider's own routes, open code, and a server anybody may run. The risk
is a small community that a price keeps small. D-3 and D-5 are written for that.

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
6. **It is sold on the web, and the apps say nothing about price or payment** (kept from ADR 0106 D-5.3).

**The answer to Q1 changes point 6 for the iOS app, later**, because of Apple's wording. Until an ADR for
selling there is accepted, point 6 stands for every app.

*Everything* in point 1 is about money. The beta's allowances and its spend ceiling still bind.

**Everything below was the author's proposal, and was accepted with it**, but for the words in D-13. The points
marked Q were put to the maintainer, and all but Q11 are answered.

### D-2 — It is still a fee for service, and what that rests on

ADR 0106 D-1's core stands: every line is public, and there is no separate paid build. Its test in D-1.3 was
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
year are 8 MB. Seeing *Upcoming* costs nothing and is how somebody learns there is a ride tonight. ADR 0128 D-16
warns that an open list lets an account that cannot join read roughly how full an event is. The author
accepts that: it is a rough size, with no names.

**No paid storage** (Q6). ADR 0106 sold *higher limits*. At that same figure 2 GB holds about 11,600
hours, so more of it would be a charge for nothing. Every account gets the same 2 GB and the same limit
on rides synced a month. *Higher limits* goes from what is sold.

### D-4 — When a membership ends

1. **A lapsed member becomes an account with no membership.** Every synced ride, their own results and
   their write-ups stay. They can read, export and delete all of it, at any time, for nothing. The
   device keeps its own copy, as always (ADR 0036 D-3).
2. **They lose** joining and planning, new results, comparing, and the AI allowance.
3. **Race times they already share stay as they are** (Q12, ADR 0128 D-14 and D-16.3). Riders who could see
   them still can. The rider sees nobody else's until they are a member again. **Nothing after the ride they
   are in is added**: a race begun before the membership ended is written and may be shared as if nothing
   had happened (ADR 0128 D-16.4). They can **stop sharing at any moment**, which clears the times for good,
   or delete a result. They are told so when the membership or the free month ends. **Shared times are never
   hidden and shown again later**: times that vanish and come back would tell other riders who stopped
   paying, and when. *Instead*: clear them for good when a membership ends. That also tells others that
   something changed, though not what, and a rider who comes back has lost them.
4. **A payment that fails** keeps the membership through the provider's retries (ADR 0106 D-6.5).
5. **Deleting the account cancels the membership first**, at the provider, then erases. If that
   cancellation cannot be made, the rider is told, the deletion still happens, and the cancellation is
   tried again from **one row that holds the provider's subscription reference and the day it was made,
   and nothing else**. It is tried every day. The operator is told at the first failure, and cancels by hand
   at the provider if it has not worked in 7 days. The row goes when the provider confirms, and **is kept for
   30 days at most**. ADR 0106 D-4.1 has the reference erased with the athlete, so this is a change to it.

**A ride under way is never stopped** (Q4). Whether a rider may ride is read **once, as the ride begins**:
the membership at *Join*, and the AI tier when the AI pacer or the AI bots start. It holds for that ride. So:

- a membership that ends mid-ride changes nothing until that rider leaves, and the result is kept;
- **coming back** to the same ride needs no new check within **10 minutes** of the connection being lost or
  the rider leaving. After that, *Join* reads the membership again. The server cannot tell a dropped
  connection from a rider who left, so one time covers both. Without it, a lapsed member could come back
  to an always-on ride for ever. A rider who stays in one may ride until they leave;
- **leaving and coming back does not stretch it.** The 10 minutes count from leaving, so by themselves they
  could be used again and again. This is a detail settled here, after Q4 was answered. *Join* therefore also
  reads the membership again **when the last read is more than 24 hours old**, however short the time away,
  and **at any *Join* to a different ride**. Only a *Join* reads it: it never takes a seat from somebody who
  is riding, and never touches the trainer;
- **a rider whose return is refused is still pedalling, so they go on riding alone**, in the same gradient
  session, as ADR 0128 D-9.2 and D-16.4 have it;
- **an AI tier that ends mid-ride** leaves the AI pacer and AI bots as they are for that ride. Each call is
  still admitted and counted one by one (ADR 0110 point 3). If the minutes or the ceiling run out, the ride
  goes on with the app's own pacer and bots and says so, as today;
- **what the trainer is holding is never disturbed.** None of these changes the slope or the power target
  it was given, and no payment state has any path to a trainer. The build proves it with a test that ends
  each tier mid-ride and compares every byte sent to the trainer with the same ride left alone. It has a
  second case, a return refused after 11 minutes, compared with a return that failed for any other reason;
- nothing from a payment closes a room, ends a connection or empties a seat, and a member's room goes on
  for everybody in it;
- a ride planned while its planner was a member still takes place.

If the server cannot read a membership at *Join*, it lets the rider in. Somebody who paid is not shut out
by our fault.

### D-5 — Friends in a private room

**A member may bring up to 4 guests at a time into their own private room or a ride they planned** (Q3).
A guest needs an account, and to be 18 or over, and pays nothing.

- Guests ride and race there like anybody else, and see that race's finish order for as long as the riders
  in it can, which is 7 days (ADR 0128 D-5). *My results*, comparing and *Upcoming* rides are for members.
  **A place taken as a guest writes no *My results* row.** The server's answer at *Join* is therefore
  *member*, *guest* or *no*, and not only yes or no.
- The places are the room maker's, and members in the room do not use them up. The fifth guest is told
  that the room has no guest place left.
- **A guest is refused in the same words when the host has no membership now**, and the two answers are the
  same byte for byte, so the answer does not say that a host stopped paying. A guest who is already riding
  stays.
- **The code tells a stranger nothing.** The tests of the account, and of being 18 or over, come before the
  code is looked at. A wrong code, and the code of a cancelled ride, get the one answer they get today. Only
  somebody who holds a right code can be told that there is no guest place.
- **The number is a setting of the server's operator**, and 4 is the hosted server's first value. It is a
  guess, and can change with no new app. A server that asks for no membership has no guests and no limit.

**Why.** In a small community the usual case is one keen rider with three friends who would not each buy
something to try it once. If everybody must pay, that ride does not happen, and nobody sees what a
membership is for. A guest costs almost nothing to serve. **Why a limit:** with none, one membership
serves a whole club. *Instead*: members only, which is simpler to build and to explain; or any number.

This is an exception to D-1.2, and the maintainer agreed to it on 2026-12-30 (Q3).

### D-6 — How the beta ends

1. **At least 60 days' notice**, by email and in the app, with the date and what changes. The email and
   the server's own pages give the price. **The app gives no price and no
   link**, only the date and D-13's sentence.
2. **No card is taken during the beta**, and no checkout is open in it.
3. **Nobody becomes a member without choosing to.** On the day, each beta account becomes an account with
   no membership. Nothing is deleted.
4. **Each beta rider still gets the free month**, whenever they choose to start it. The beta does not use
   it up.
5. The beta cannot end this way until the maintainer has recorded the risk acceptance, the terms of sale
   are published and, if an iOS app reaches the hosted server by then, the server's switch for iOS works (D-9,
   build issue j). Until then it goes on, free.

### D-7 — The free month needs no card

**Accepted** (Q7): the server gives it, and the payment provider is not involved unless the rider
chooses to pay.

- The rider starts it, in the app or on the account page, once. It is one calendar month, and **ends by
  itself**: nothing is charged and no reminder is needed to avoid a charge. A mail 7 days before says when
  it ends.
- It is the membership without AI, which has its own 3 free write-ups.
- Once for each person, by the confirmed email address, as the free write-ups are (ADR 0106, amendment of
  2026-12-10). This is a second count beside the same fingerprint, so the privacy policy changes first.
- **A rider who pays early, during the month, is charged when it ends and not before.** For that rider the
  provider is involved: the checkout takes a card and delays the first charge to the day the month ends,
  and shows that day. Cancelling before it costs nothing. The 14 days for a refund start at the charge.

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
   $1.82 a month, sold on the web. Sold through Apple at 15% it leaves $19.40 more, or **$1.62 a month**
   ($25 less 8% tax, less $3.75, over 12). So **a rider who uses every allowance should cost no more than
   $1.60 a month**, or the price or the allowance changes. If it is never sold through a store, $1.80 will do.
3. **Allowances proposed**, all to be set from the measurement:

   | | Amount | Cost at today's estimates, **not measured** |
   |---|---|---|
   | Write-ups | 30 a month (ADR 0105 D-6.4, kept) | $0.06, or $0.18 if each used its whole token limit |
   | AI pacer and AI bots | Minutes, none until measured. **After the beta they are this tier's** (Q8) | $0.10 to $0.20 a riding hour, so the $1.42 left buys 7 to 14 hours |
   | Re-plans on the project's key, fit checks | None, as today | |

4. **What has been sold must be deliverable.** The beta's ceiling of $20 a month covers hosting too. With
   about $10 of hosting it leaves $10, which is **6 riders** using $1.60 each. So before the tier opens
   the ceiling is raised by a ruling (Q9), and the checkout for it closes when the riders who hold it,
   using everything, would pass what is left. A paying rider is not refused in week three because others
   used the money.

### D-9 — The app stores

**Android: web only, as D-1.6 has it.** Google's explanation allows it. Nothing to enrol in and no fee.
That page would even allow a sentence such as *go to our website*, with no link. Saying nothing about
paying is this project's choice, not Google's rule. Two consequences are easy to miss:

- **The app must not link to the account page**, because that page leads to a checkout.
- **Nor may any page the app opens, or any page those link to on the way to a checkout.** Today the app opens
  the privacy policy, the terms, the account deletion page, the Consumer Health Data page and this
  repository. The header those pages share under #5114 is included. Where one must mention the terms of sale
  or the account page, it does so in plain words with no link.

**iOS: this had to be settled before an iOS app that reaches the hosted server is submitted** (Q1; it was
ADR 0106's Q5). It now is. A membership used in the app makes it sharper than write-ups did.

| Option | What it costs | On Apple's written rules |
|---|---|---|
| **A. Web only**, nothing in the app | No commission, nothing to build | **Not allowed as written**: 3.1.1 applies, and neither 3.1.3(b) nor (f) lets us out. A reviewer might pass it, and might reject a later update after people have paid |
| **B. In-app purchase on iOS, beside the web**, for **both** the membership and the AI tier | 15%, in place of Paddle's fee: $0.60 of $4, $5.25 of $35, $1.05 of $7, $9 of $60. A second way to pay, with its own checks, renewals and refunds. **A price screen in the iOS app, which reverses D-1.6 there** | Meets 3.1.3(b), but only for what is really sold in the app. A tier sold on the web alone would still not work on iOS |
| **C. A link for US riders** | Apple's commission on it was none when ADR 0106 was written, under appeal; not re-read. The app must know its storefront. It also reverses D-1.6 | The link is allowed. **The words do not say it replaces in-app purchase**, so it adds to B |
| **D. Nothing a fee buys works in the iOS app** | No fee. On an iPhone a member has no rides with others, no new results, no comparing and nothing of the AI tier, neither its write-ups nor its pacer and bots | Nothing to unlock. What is free stays: riding alone, sync, history, export, deletion, the 3 write-ups and the rider's own key. Today's position is stricter: iOS hides the server ([#1773](https://github.com/openzigs/onyourleft/issues/1773)) |

**Accepted: selling in the iOS app beside the web (B), later, and nothing a fee buys in the iOS app until
that is built (D). Not the web only (A).** So once anything is sold, the iOS app has **none of what a fee
buys** until it sells the same thing itself. If the AI tier is not on sale there, it does not work there.
**B reverses D-1.6 for iOS**, from the day its own ADR is accepted. Had D-1.6 stayed for everybody, D would
have been the only option that fits both it and Apple's words, for good.

**An iOS build during the beta.** Nothing is sold then, so the author reads 3.1.1 as having nothing to act on,
and a build that reaches the server could be submitted. It needs:

- **a switch the server controls, in its first version.** Copies already installed do not update on the day
  the beta ends. So the hosted server tells each app what it offers on that platform, and the app shows no
  more than that. The server also refuses *Join*, and the other paid routes, to an iOS build while the switch
  is off. It is read as a ride begins, never during one, and **a server that sells nothing leaves everything
  on**;
- **a plain warning before a rider pays on the web**, on the account page, that none of it works on an iPhone
  or iPad yet;
- **careful review notes.** Guideline 2.2 says that betas and trial versions *"don't belong on the App
  Store"*. The app is not a beta. The server is in a test. The notes say that the app is complete, that
  nothing is on sale, and what will change.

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
- it is read at three places: *Join* and planning; the comparing reads; and the AI allowance, which for the
  AI pacer and AI bots is **once, as they start**, and is then held for that ride (D-4). Tests: a tier that
  ends mid-ride closes no seat, stops no pacer and changes no byte to the trainer; a rider without one is
  refused; a return within 10 minutes is checked again when the last read is over 24 hours old, and so is a
  *Join* to a different ride; a guest's race writes no *My results* row; a full room and a host with no
  membership refuse a guest with the same bytes, and a cancelled ride answers as a wrong code does; a return
  refused after 11 minutes leaves the rider riding alone, with the same bytes to the trainer as any failed
  return;
- a guest place on a member's private room, its number a setting (D-5);
- what the server offers on each platform, told to the app and held by the server (D-9);
- a deletion whose cancellation failed: the one row of D-4.5, and its end;
- the free month and its count by address (D-7);
- *"3 free write-ups … then a paid plan's 30 a month"* becomes the AI tier's. The free-write-up part was
  already moved to #3512 and #3513;
- a lapsed plan keeps results, and leaves shared times as they are (D-4.3).
  *Lowers limits* now means D-3's table;
- the app has **no link to the account page**, and neither has any page the app opens (D-9);
- off unless configured: with no setting, and on the hosted server during the beta, every rider with an
  account is a *member* to the test, so a *My results* row is written for any of them who turned that on. A
  test reads one back on a server with no setting (ADR 0106 D-7, ADR 0128 D-16.2).

**[#3518](https://github.com/openzigs/onyourleft/issues/3518)**: four products, or two until D-8, at the new
prices, and changing between tiers. **A first charge
that can be delayed to a given day**, for a rider who pays during the free month (D-7). Paddle's refund
policy says sales are not refundable except by law or at its discretion
(<https://www.paddle.com/legal/refund-policy>). **Get its written word that it will honour our 14 days
before the terms of sale promise them.**

**[#3519](https://github.com/openzigs/onyourleft/issues/3519)** (the cost model): its revenue table is
$4, $35, about $7 and about $60, not $3 and $25, with D-10's payer counts. It needs the tax assumption
as an `inferred` input, a 15% store row, the free month, and D-8's $1.60 line. The AI rows wait on #3516.

**[ADR 0128](0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md)** is Accepted, and **its
D-16 agrees with this ADR**: one test, held by the server and open to everybody by default; nothing hidden
and shown again; no seat taken; the same 10 minutes, 24 hours and *Join* to a different ride; a guest who
saves no result, with one refusal; and the same words. Nothing in it has to change. It left two things to
this ADR, and both are answered: an account with no membership sees *Upcoming* (Q2), and a guest needs no
membership (Q3). What is still to be built where the two meet:

- *Home*'s card (its D-3.8) shows to an account with no membership, and its bright button is then not *Join*;
- the *Upcoming* list and an event's page are read by any account, with D-13's words in place of *Join*;
- its build issues for joining, results and comparing each gain the test. **The first part can ship in the
  beta with the answer always yes**, since everybody has everything until it ends.

### D-12 — Earlier decisions, clause by clause

| Clause | What happens |
|---|---|
| **0106** D-1.1, D-1.3 | Stand (D-2) |
| **0106** D-1.4 | **Superseded in part.** *"A rider who never pays … keeps every feature they have"* stops being true on the hosted server: after the beta they lose rooms, new results and comparing. Kept: no path in the app needs a fee, and a rider with no server, or on a self-hosted one, keeps everything |
| **0106** D-1.2 | **Superseded in part**: the fee now also buys riding with others on the project's server. The unpaid path for that is a server of one's own |
| **0106** D-2 | **Superseded**, except the 3 free write-ups and the rider's own key |
| **0106** D-3 | **Superseded**: the prices, the plans and the arithmetic. Kept: yearly below twelve months, tax included |
| **0106** D-4.1, D-4.4 | **Superseded in part**: a tier and a source are added, it is read in the three places of D-11, and the provider's reference may outlive the account by up to 30 days when a cancellation failed (D-4.5) |
| **0106** D-4.2, D-4.3, D-5.1, D-5.2 | Stand: the signed webhook, the opaque reference, the account page with no ride data, Paddle |
| **0106** D-5.3 | **Superseded in part.** The app may also say that a thing is for members, start the first month, and say that it ends. That is more than the plan state and the quota D-5.3 allows. Kept on every platform, and on iOS until the ADR for option B is accepted: no price, no payment, no link and no word on where to pay |
| **0106** Q5 | Answered by Q1 here: Apple's words do not allow it. Option B, once its own ADR is accepted, reverses D-5.3 for iOS |
| **0106** D-6.1 to D-6.3, D-6.5 | Stand: cancel at any time, a refund within 14 days, a reminder before a yearly renewal |
| **0106** D-6.4 | **Superseded in part**: what a lapsed account has is D-3. Kept: no data is lost |
| **0106** D-7, D-8 | Stand |
| **0106** amendments | Stand: no checkout before the risk acceptance, US only, the address fingerprint |
| **0105** D-3.1, D-3.2 | **Superseded in part**: rooms are free in the beta and for guests only |
| **0105** D-3.3 | **Superseded in part**: its *30 hosted write-ups a month per paying rider* are for a member with AI, and the question it left open is answered (Q6): a paying rider's storage is the same 2 GB. Kept: limits are settings, and a self-hosted server has none |
| **0105** D-6.3, D-6.4 | **Superseded in part**: *a paying rider* is a member with AI |
| **0110** point 1 | **Superseded in part** (Q8): after the beta the minutes are the AI tier's. Point 3 stands: each call is admitted and counted |
| **0036** D-3, D-7; **0057** D-2, D-3 | Stand, unchanged |

### D-13 — Public sentences that become untrue

⚠️ **These words are not approved (Q11). None is changed by this ADR.** Each changes in the step that makes
it untrue: the day the beta ends, or an iOS release that reaches the server. **A sentence inside the app
needs a release before that day**, so its proposed words are true both before and after it. **The search is
run again on the day**, because texts change until then.

| Where | Now | Proposed |
|---|---|---|
| `README.md:26` | *"no subscription and no account"* | *"riding alone needs no subscription and no account"* |
| `README.md:27` to 29 | An instance is optional, and on one you can ride with friends and get AI features | Add: *"On a server you run, all of it is free. On the project's own server, riding with others needs a membership."* |
| `README.md:302` | *"“Free” means free to you."* | *"The app, the code and riding alone are free to you, and so is everything on a server you run."* |
| `apps/mobile/APP_STORE.md:67` | *"There is no account to make and no subscription. Your rides are kept on this device, and they leave it only when you export them yourself."* The second sentence becomes untrue with sync | *"Riding alone needs no account and no subscription. Your rides are kept on this device, and they leave it only when you export them or sync them with a server you chose."* Under option B add: *"Group rides and races on the project's server need a membership."* |
| `APP_STORE.md:115`, `:119` (review notes) | No account, no sign-in anywhere | Rewritten with a test account that is a member (guideline 2.1) |
| `apps/mobile/RELEASE.md:1192` | *"free, no in-app purchases"* | *"free, with in-app purchases"*, under option B |
| The Google Play listing, whose text is not in this repository | To be read on the day | Say which features need payment, as the policy asks |
| **In the app:** `apps/web/src/views/AboutView.tsx:166` | The project's server *"is in a beta, by invitation only, for adults in the United States"* | *"it is by invitation only, for adults in the United States"* |
| **In the app:** `apps/web/src/views/InstanceView.tsx:149` | The same | The same words |
| **In the app:** `apps/web/src/ride-analysis/hosted-consent.ts:200` | The consent offers *"a new account's free write-ups, given once, and … some minutes a month"* | A draft for that sentence: *"…and only for what your instance gives you on it: a new account's free write-ups, given once, and, where your instance offers them to you, a number of write-ups and some minutes of the AI pacer and AI bots each month."* The rest stays. It is a new version, so riders who agreed are asked again, which needs #3982 first. **Its final text is approved separately** (Q11) |
| `docs/privacy-policy.md:53`, `:558` | *"It is in a beta: by invitation only"* | *"It is by invitation only"*, the rest as it is |
| `docs/hosted/consumer-health-data.md:17` | *"in a beta that is by invitation only"* | *"The hosted instance is by invitation only"* |
| `docs/hosted/terms-of-service.md` section 1 | *"It is a beta. It may change, stop for a while or close."* | *"It may change, stop for a while or close."*, with the notice that follows |
| `docs/hosted/breach-notification.md:31`, `docs/operating-an-instance.md:246` | *"The beta is not offered …"*, *"The hosted beta's ceilings"* | *"The hosted server"* for *"the beta"* |
| `docs/privacy-policy.md:97` to 105 | The key is used *"for a paying rider's write-ups"*, and some minutes of the pacer and bots | *"for the write-ups, and the minutes of the AI pacer and AI bots, of a member with AI"* |
| `privacy-policy.md:596` | *"a new account's 3 free write-ups … and a monthly allowance of minutes"* | *"3 free write-ups for each account, once, and the monthly allowance of a member with AI"* |
| `privacy-policy.md:531` to 534, `:646` to 653 | The fingerprint counts free write-ups, and is what an erased account leaves | Add: *"and whether it has had its free month"*, and *"If we could not cancel your membership when you deleted your account, we keep the payment company's reference for it until it is cancelled, for 30 days at most, and nothing else."* |
| `privacy-policy.md:634` | Paddle: *"no checkout is open"* | *"sells the membership: a payer's email address, payment details and country, and an opaque reference; never a ride"* |
| `docs/delete-your-account.md:57` to 61 | The fingerprint, as above | Both additions, the second under **Kept**, and *"Deleting your account also cancels your membership."* Under option B: *"If you bought it from Apple, cancel it with Apple too."* |
| `docs/hosted/consumer-health-data.md:69`, `:117` | *"3 free write-ups, given once"*; Paddle *"is not in use"* | The privacy policy's words |
| `docs/hosted/terms-of-service.md` section 4 | *"Sync, history and private rooms are free"*; *"There is no paid plan yet."* | *"An account is free: sync, history, export and deletion. Riding with others needs a membership, or an invitation from a member. AI on our key is a higher tier. The terms of sale have the prices."* That last sentence is plain text **with no link** (D-9) |
| `terms-of-service.md` section 11 | *"This server is a free beta"* | *"This server is run by a small open-source project."* |
| `docs/hosted/terms-of-sale.md` sections 2, 3 and 6 (never published) | Paying buys AI and *"higher limits"*, *"not a feature"*; $3 and $25; *"drops to the free limits"* | *"Paying buys riding with others on this server, and in the higher tier AI on our key. All of it is free on a server you run yourself."* D-1's prices, D-7's month, and D-4's words on what is kept |
| `docs/operating-an-instance.md:672`, `:722` | *"a paying rider's write-ups"*, and that nobody holds the entitlement | *"a member with AI's"* |
| `docs/privacy-policy.md:632`, `docs/hosted/consumer-health-data.md:112`, `docs/hosted/processing-agreements.md:22` | The mail sent is codes, and notices that *"something about your account changed"* | Add: *"and mail about the server and your membership: when the beta test ends, when your free month is about to end, before a yearly renewal, and when your membership has ended"* |
| `docs/privacy-policy.md:1186` | What the project holds about a rider: *"your account on the project's own instance or on its hosted instance"* and what is in it | Add: *"and, on the hosted instance, your membership: which kind it is, whether it is a free month, whether it is active, when it ends, and the payment company's reference for it. It never holds your card."* |
| `docs/privacy-policy.md:644` | What is kept for as long as the account is | Add: *"Your membership's record, for as long as your account is kept."* |
| `docs/hosted/processing-agreements.md:24` | Paddle's agreement is not needed yet | In place before the first charge |
| `docs/self-hosting/vps.md:711`, `:720` | *"Before the beta grows past its first invites"*, *"The invite-only first beta"* | *"The hosted server"* for *"the beta"*, or removed once #3514 is built |
| `docs/self-hosting/vps.md:727` | 30 write-ups a month for *"a rider holding the paid entitlement, which nobody does while checkout is closed"* | *"a member with AI"* |
| `docs/moderation/dsa-scope.md:177` | A question on taking payment stays open *"because no checkout opens"* | A new dated entry, written before a checkout opens. The dated entries of the beta stay as they are |
| `docs/moderation/illegal-content-risk-assessment.md:426` | Lists *"any revenue, sponsorship or paid tier"* as a change that calls for a new look | The new look is made before a checkout opens, and recorded there with a date |
| `apps/instance/src/errors.ts:226` | Free write-ups once, *"and a monthly allowance starts again next month"* | True as it stands. Read again when the tier is built |
| [#5114](https://github.com/openzigs/onyourleft/issues/5114)'s welcome page, in the open pull request #5125 | That joining is by invitation, with nothing to pay during the test. Its words may still change | True until the beta ends. Then: *"An account is free, and by invitation at present. Riding with others needs a membership."* Still no price there while the app can open it (D-9) |
| [#3504](https://github.com/openzigs/onyourleft/issues/3504)'s text | *"Sync, history and rooms are free within limits"* | *"Sync and history are free; riding with others is for members after the beta"* |

**Still true**: *"The app is free, on the App Store and on Google Play"* (`store-links.tsx:19`), that files
move in and out with *"no account, no paid tier"* (`TransferView.tsx:587`), and About's *"You need no
account and no server"* (`AboutView.tsx:158`; line 166 of that file does change, above). The project's
website is not in this repository and needs the same reading.

**New words in the app**, not approved yet, on Android and with no price or link:

- *Riding with others on this server is for members.* · *You can still ride everything on this device.*
- *You can join a member’s private ride with their code.* · *This room has no guest place left.*
- *You can ride with others for a month to try it. It ends by itself.* · *Start my month* · *Your month
  ends on {date}.* (That it is free and needs no card is said in the email and on the server's own pages:
  D-1.6 keeps price and payment out of the app.)
- *The beta test ends on {date}. After that, riding with others on this server is for members.*
- *This is not available on iPhone or iPad on this server.*
- *Your membership has ended. Your rides and results are still here, and you can export or delete them.*
- *Riders who rode the same race, and who share their own times, can still see the times you share. You can
  stop sharing at any moment.* (Shown only to a rider who shares.)
- *You are riding on alone.* (Before the first sentence above, when a return is refused in a ride.)

**New mail**, not approved yet. Mail may give the price; the app may not:

- **The beta ends**: *The beta test of the On Your Left server ends on {date}. Nothing you synced is deleted,
  and riding alone stays free. After that day, group rides, races, results and comparing need a membership:
  $4 a month or $35 a year, tax included. Your first month is free and needs no card. You do not have to do
  anything, and you will not be charged unless you choose to pay.*
- **The free month is ending**: *Your free month ends on {date}. Nothing will be charged. To go on riding with
  others after that, choose a plan on your account page.*
- **Before a yearly renewal**: *Your membership renews on {date} for {price}, tax included. You can cancel
  before then on your account page.*
- **The membership has ended**: *Your membership has ended. Your rides and results are still there, and you can
  export or delete them at any time, for nothing.* And to a rider who shares race times, the app's sentence on
  sharing.

**New words on the account page**, not approved yet, where a rider pays:

- *Your membership does not work on an iPhone or iPad yet.* (Until option B is built.)
- *You are in your free month. If you pay now, your first charge is on {date}.*

## Consequences

**What this gives.** The price is for the thing that needs the server. Riding alone and one's own data are
never behind it. Very few members pay for the machine.

**What it costs.** Three kinds of rider to explain instead of one. A membership check in the room, results
and comparing code. A seller's duties, as ADR 0106 said. On iOS either a second payment system or none of
what a fee buys. **And fewer riders**: a price on group rides, beside a free competitor, may leave them
empty. The guests, the free month and an open *Upcoming* list are the answer to that, and may not be
enough.

**Build issues**, not opened yet. Sizes are story points.

| | Issue | Points | Waits for |
|---|---|---|---|
| a | The entitlement's tier and source, and one function that answers *may this rider join* (in #3517) | 5 | This ADR |
| b | The check at *Join*, planning, results and comparing, with the never-mid-ride tests | 3 | a, and ADR 0128's first part |
| c | Guest places | 3 | b |
| d | The free month, and its count by address | 3 | a |
| e | What a rider without a membership sees in the app | 3 | b, and D-13's words |
| f | The end of the beta: the notice, and the switch from *everybody has everything* | 3 | a to e |
| g | The AI tier's allowances and its closed-when-full checkout | 3 | #3516, then the price and the new ceiling |
| h | The public texts of D-13. Those inside the app ship in a release before the date | 3 | The date the beta ends |
| i | An ADR for in-app purchase on iOS, then its build | 2, then 8 | Nothing. It comes before any price in that app |
| j | What the server offers on each platform, told to the app and held by the server | 3 | a. **Before the first iOS build that reaches the hosted server** |

## What the maintainer was asked

**Q1 to Q10 and Q12 were answered on 2026-12-30, each as recommended. Q11 is open.** The
questions stand as they were put.

| | Question | Recommended | Instead |
|---|---|---|---|
| **Q1** | What does the iOS app do about **everything a fee buys**: rides with others, new results, comparing and the AI tier? **Settled before an iOS app that reaches the hosted server is submitted** | **Sell both tiers in the iOS app too, beside the web (B). ⚠️ This reverses D-1.6 for iOS: the app would show prices and take payment.** Until it is built, none of what a fee buys works on iOS (D) | Keep D-1.6 everywhere, and none of it ever works on iOS (D for good). Or web only, against Apple's words (A) |
| **Q2** | What does an account with no membership keep? | **Sync, backup, history, export, delete, and seeing *Upcoming*** | Export and delete only |
| **Q3** | Friends in a member's private room? | **Yes, up to 4 guests at a time, free, the number a setting** | Members only; or no limit |
| **Q4** | A membership or an AI tier that ends mid-ride? | **The ride goes on to its end as it began, AI pacer and bots included, and the trainer is never disturbed. Coming back after more than 10 minutes away is checked again** | None: the author advises against any other |
| **Q5** | The 3 free write-ups? | **Keep them, once for each account, member or not** | Only in the AI tier |
| **Q6** | Sell more storage? | **No. Everybody gets the same 2 GB** | A higher limit for members |
| **Q7** | Does the free month need a card? | **No. The server gives it and it ends by itself** | Paddle's trial with no card, once finished; or a card first |
| **Q8** | The AI pacer's and AI bots' minutes after the beta? | **In the AI tier, set from the measurement** | Some for every member |
| **Q9** | The monthly spend ceiling once memberships are sold? | **Keep $20 until the AI tier opens, then raise it by a ruling to what the sold allowances need** | ADR 0105's $50 at once |
| **Q10** | How long is the notice that ends the beta? | **60 days** | 30, or 90 |
| **Q11, open** | The words in D-13, for the public texts, the app, the mail and the account page? **Not the AI consent**: its final text is put to the maintainer separately, when the AI tier is built | **Approve as written** | Changes |
| **Q12** | Race times a rider already shares, when their membership ends? | **They stay as they are, and the rider can stop sharing at any moment** | Clear them for good. Hiding them and showing them again later is not offered (ADR 0128 D-16.3) |

Donations (ADR 0106 Q7) stay as they were: not decided, and none recommended.

## What could not be confirmed

- **How Apple's reviewers apply 3.1.1 and 3.1.3(b)** to an app that only signs in, on the US storefront
  above all. The words are clear and practice may differ. Apple can be asked before a submission.
- Whether a reviewer would take a server in its test for a beta version of the app (guideline 2.2).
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
- **Other riders can tell from the app who stopped paying.** Then D-4.3 is broken.
- **A payment state ends a ride, or changes what a trainer holds.** Then D-4 is broken, and it is a safety
  matter too.
- **Something works only on the hosted server.** Then it is sponsorware (D-2).
- The measured AI cost is over D-8's line at every allowance worth having. Then the tier is dropped or
  priced again.
- Rooms stand empty after the beta. Then the price is on the wrong thing.
