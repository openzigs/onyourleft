# ADR 0106: Paying for the hosted service — a fee buys service, never code

- **Status**: **Proposed, 2026-11-29**, for the owner. It stays Proposed until the owner accepts it
  on its pull request. **D-1 to D-5 record the owner's rulings of 2026-11-29**; the rest is the
  author's and is marked *the author's choice* where it is made, and the questions the rulings
  leave open are in *What the owner has not decided*. **Nothing is built by this ADR**, and **no
  price is fixed by it**
- **Date**: 2026-11-29
- **Deciders**: **the owner**, in rulings given for this ADR on 2026-11-29 and recorded in Context
  in the author's words (given in conversation, so there is no verbatim text to quote; the owner's
  acceptance on the pull request is the record). **The author** wrote the wording, the comparison
  and the engineering
- **Issue**: the hosted-service epic [#3504](https://github.com/openzigs/onyourleft/issues/3504),
  filed with this pull request, beside
  [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md), which this ADR depends
  on
- **Rests on**: the same desk research report of 2026-11-29 as ADR 0105, section 4 (payment). Every
  fee below carries the date and the source the report gives. It is not legal or tax advice
- **Number**: **0106**, taken in the same pull request as ADR 0105; see that ADR's *Number* line
- **Supersedes**: **nothing.** It applies [ADR 0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md)
  D-2 and D-3 and [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-7 as written, and says
  why a fee for the hosted service is inside them. No ADR gains an amendment from this one
- **Relates to**: [ADR 0001](0001-licence.md) (AGPL-3.0), [ADR 0025](0025-app-store-additional-permission.md)
  (the app-store permission), ADR 0057 D-3.1 and D-3.3, ADR 0105 D-3 and D-6,
  [`docs/cost-model.md`](../cost-model.md) §"What it costs to be given ten dollars"

> ## ⚠️ What this ADR decides, in one paragraph
>
> **The code is free and stays free**; a fee buys the project's **service** on its own box, never a
> feature of the source. A small fee pays for hosted AI write-ups on the project's key and for
> higher limits on the hosted instance, with **a monthly plan and a cheaper yearly plan** (about
> $3 a month or $25 a year, **indicative only**; the price is the owner's to set). It is sold **on
> the web**, recommended through a **merchant of record** that charges and files EU VAT and US
> sales tax, with **no purchase screen, price or payment link inside the apps at first**, because
> of the app stores' rules. The instance learns of a payment from a signed webhook and keeps one
> entitlement per athlete; it never sees a card. A self-hosted instance shows nothing paid.

---

## Context

### What the owner ruled on 2026-11-29

1. **The code is free and stays free**: ADR 0057 D-2 and D-3. A fee buys service, never code. No
   sponsorware.
2. **A small fee for hosted AI and higher limits** on the hosted instance (ADR 0105 D-3).
3. **Both a monthly and a yearly plan**, the yearly cheaper. Indicatively about $3 a month or about
   $25 a year; the final price is the owner's decision.
4. **Sold on the web, recommended through a merchant of record** that handles EU VAT and US sales
   tax, compared against Stripe.
5. **No in-app purchase UI at first**, and the app-store rules recorded as the reason.
6. **An entitlement flag on the instance, a webhook, and a web account page**; refunds and
   cancellation; what a self-hoster sees (nothing paid).

### What the rules already say

- **ADR 0057 D-3.1** does not permit *"a paid service a rider or a self-hoster must buy: a
  subscription …"*, and says *"Any optional paid service a rider chooses … stays optional, and the
  path without it keeps working."*
- **ADR 0057 D-3.3** does not permit *"Sponsorware or paid plugins: a feature, a source file or a
  build that is available only to people who pay."*
- **ADR 0036 D-7** and ADR 0057 D-2: nothing a rider does, nothing that records a ride, and nothing
  a self-hoster runs may require a paid service.
- **`docs/cost-model.md`** already found that a fixed per-transaction fee is what hurts a small
  payment: at Stripe's 2.9% + $0.30 (read 2026-09-15), $4 a month loses 10.4% to fees and $48 a
  year 3.5%.

### What taking money costs, read 2026-11-29 (from the research report)

| Provider | Fee | On $3 a month | On $25 a year | Charges and files EU VAT? | Source given |
|---|---|---|---|---|---|
| Stripe Payments + Billing | 2.9% + $0.30, + 0.7% Billing; + 1.5% international card, + 1% conversion | about $0.41 (14%) | about $1.20 (4.8%) | **No**: Stripe Tax calculates (0.5% a transaction, secondary source); the seller registers and files | stripe.com/pricing; the Billing rate from secondary pages dated October and November 2026 |
| Stripe Managed Payments (merchant of record) | + 3.5% on Payments | about $0.51 (17%) | about $2.08 (8.3%) | Yes, in *"more than 75 countries"* | stripe.com/pricing |
| Paddle | 5% + $0.50 | $0.65 (22%) | $1.75 (7%) | Yes | paddle.com/pricing |
| Lemon Squeezy | 5% + $0.50, small extras outside the US | $0.65 (22%) | $1.75 (7%) | Yes | lemonsqueezy.com/pricing |
| Polar | Starter 5% + $0.50, + 1.5% non-US cards; Pro ($20 a month) 3.8% + $0.40 | $0.65 (22%) | $1.75 (7%) | Yes | polar.sh/resources/pricing |
| Apple in-app purchase | 15% (Small Business Program); 26% standard in the EU | $0.45 | $3.75 | Yes (Apple sells) | developer.apple.com, small business program and apps in the EU |
| Google Play billing | 10% on subscriptions + 5% billing fee in the US, UK and EEA | $0.45 | $3.75 | Yes | secondary sources, October to November 2026; Google's own page not read |

The $25-a-year column is the author's arithmetic from each row's fee; the report computed the same
rows at $30. **The monthly plan loses 14% to 22% to fees; the yearly plan 5% to 8%.** That is why
the yearly plan is cheaper (D-3).

### Tax, from the research report

A business outside the EU owes VAT on digital services to EU consumers **from the first sale**
(the €10,000 threshold is for EU-established sellers), registering once under the non-Union One
Stop Shop and filing quarterly at each rider's country rate. The UK also taxes from the first
sale. US state sales tax on software services varies by state. Five secondary guides agreed and
one disagreed; the Commission's own page was not read. **A merchant of record is the seller of
record** and charges, files and remits that tax.

### The app stores, from the research report (late 2026, and moving)

- **Apple guideline 3.1.1**: digital features unlocked in an app use in-app purchase. Apps under
  **3.1.3** *"cannot, within the app, encourage users to use a purchasing method other than in-app
  purchase, except for apps on the United States storefront"* (developer.apple.com, read
  2026-11-29).
- **Apple, US storefront**: a link or button to a web checkout is allowed; Apple's fiscal 2026
  annual report says an injunction prevents a commission on those purchases, and secondary sources
  say its appeal is heard in early 2027. Treat 0% as temporary.
- **Apple, EU (the DMA terms)**: 26% on in-app purchase, 20% with another processor inside the
  app, 15% on sales within 7 days of a link-out; 15%, 10% and 10% for Small Business Program members
  (Apple's EU page).
- **Reader apps** are *"magazines, newspapers, books, audio, music, and video"*; a sync service is
  not one.
- **Google Play**: in the US, UK and EEA, linking out or using another billing system is allowed
  through enrolment programmes, and Google still charges a service fee on them (secondary sources;
  fees collected from 2026-10-01). Whether a US link-out carries a fee is disputed between sources.
- **Not confirmed**: whether an app that only **signs in** to an account paid for on the web, with
  no purchase button and no price, passes Apple's review without also offering in-app purchase.
  The author recalls guideline 3.1.3(f) (a free stand-alone companion to a paid web tool) and
  3.1.3(b) (multiplatform services) as the relevant texts; **neither was read on 2026-11-29**.

---

## Decision

### D-1 — The code is free, and a fee buys the project's service only (ruling 1)

1. **Every line of source stays under its licence** (AGPL-3.0-or-later under `apps/`, Apache-2.0
   under `packages/`, `CLAUDE.md` §3), in this public repository. Nothing is held back, delayed or
   built into a separate paid build. The entitlement, webhook and quota code is itself AGPL, in
   `apps/instance`.
2. **The fee buys capacity on the project's box and model spend on the project's key**, not a
   feature. Every feature the fee is tied to is available without paying, by these paths:
   - **Hosted AI write-ups**: on a self-hosted instance with its local model or the rider's own key
     (ADR 0046), and on the hosted instance with the rider's own key (ADR 0105 D-6.3);
   - **Higher limits**: a self-hosted instance has none (D-7).
3. **So it is not sponsorware under ADR 0057 D-3.3**: no feature, source file or build is available
   only to people who pay. What is available only to people who pay is the project spending its own
   money on their behalf. *The author's reading* of D-3.3, which the owner confirms by accepting
   this ADR (Q1). If a feature ever existed only on the hosted instance and only for payers, it
   would be sponsorware, and this ADR would be wrong.
4. **It is optional under ADR 0057 D-3.1.** No path in the app needs it; a rider who never pays,
   or never uses the hosted instance, keeps every feature they have.

### D-2 — What the fee pays for (ruling 2)

- **Hosted AI write-ups and re-plans on the project's key**, within a monthly quota (ADR 0105
  D-6.4).
- **Higher limits** on the hosted instance: storage, rides synced a month, rooms (ADR 0105 D-3.3).
- **Nothing else.** A free hosted account keeps sync, history and rooms within their limits, export
  and deletion, and the right to bring its own model key.

### D-3 — Two plans, the yearly one cheaper (ruling 3)

- **A monthly plan and a yearly plan**, the same entitlement, the yearly price below twelve months
  of the monthly. **Indicatively about $3 a month and about $25 a year.** These are **not
  decided**: the final prices, the currencies, and whether VAT is shown inside the price are the
  owner's (Q2).
- **Why yearly is cheaper**: a fixed fee per charge. At the indicative prices the monthly plan loses
  about $5 to $8 a year to fees and the yearly one about $1.20 to $2.08 (the table above).
- **What the fee must cover**, from the report's model: about $11 a month at 100 hosted riders and
  $30 at 1,000, box, storage and AI included. At $25 a year after about 10% fees and VAT inside the
  price, about 20 payers cover 1,000 riders; the 2% to 5% paying share is the report's assumption,
  with no source read for it.

### D-4 — The instance holds one entitlement per athlete, set by a signed webhook (ruling 6)

1. **One entitlement row per athlete**: plan (`monthly` or `yearly`), state (`active`, `past_due`,
   `cancelled`, `expired`), the end of the paid period, and the provider's opaque customer and
   subscription references. **No card, no billing address and no tax number** are kept on the
   instance; the provider holds them. The row is scoped to its athlete like every other row, is in
   the account export, and is erased with the athlete (except what tax law requires the seller, the
   provider, to keep).
2. **A webhook from the provider sets it.** One `POST` route on the hosted instance, with the
   provider's signature verified over the raw body before anything is parsed, a timestamp
   tolerance, idempotency on the provider's event id, and an answer that never echoes the body.
   Events in the wrong order resolve by the provider's event time. An unsigned or wrongly signed
   call changes nothing and is logged without its body. *The author's choice* of shape, for the
   build issue.
3. **Checkout carries an opaque reference, never the athlete's id in clear.** The web account page
   (D-5) starts a checkout with a single-use reference the instance minted for that athlete, and
   the webhook maps it back. The provider learns the rider's email address and payment details,
   which it needs as seller, and no ride data.
4. **The entitlement is read only where a paid thing is decided**: the quota check before a hosted
   job (ADR 0105 D-6.4) and the limits (ADR 0105 D-3.3). Nothing else in the instance branches on
   it.

### D-5 — Sold on the web, through a merchant of record, with no purchase UI in the apps (rulings 4 and 5)

1. **A web account page on the hosted instance's origin**, over TLS on the box (ADR 0105 D-2.3),
   signed into by the rider's emailed link or code through a separate, single-use billing token that
   only a POST redeems (ADR 0105 D-2.3), and later a passkey (ADR 0105 D-2.4). It
   shows the plan, starts a checkout, opens the provider's portal to cancel or change plan, and
   lists invoices from the provider. **It holds no rider data**: no ride, no history, no sync. That
   keeps it outside ADR 0047 D-11, whose rule is about sealed features in a web build loaded from a
   website; the page offers none.
2. **A merchant of record is recommended** (Q3 picks it): Paddle, Lemon Squeezy, Polar, or Stripe
   Managed Payments if Stripe is preferred. It is the seller, so it charges, files and remits EU
   VAT, UK VAT and US sales tax, and handles chargebacks. **Plain Stripe is cheaper by 2 to 4
   points and leaves the project to register for the non-Union OSS and file each quarter**, which
   is not worth it for a few hundred payers.
3. **No purchase screen, price, payment link or call to action inside the apps at first.** The app
   may show that an account has the paid plan and how much of its quota is left, because that is
   the state of the rider's own account. The reasons, from the store rules above:
   - **Apple 3.1.1 and 3.1.3**: a link out to a web checkout is allowed on the US storefront only,
     and the US position is under appeal; in the EU a link-out still carries a commission, and
     elsewhere it is not allowed at all.
   - **Google Play**: linking out or alternative billing needs enrolment in a programme and still
     carries a service fee in the US, UK and EEA.
   - **In-app purchase** costs 15% (both stores' small-business rates) and needs product setup,
     receipt checking and a second entitlement path.
   Web-only sale avoids the commission, the VAT filing and both stores' moving link rules. **Whether
   Apple accepts the iOS app with no in-app purchase** is not confirmed (Context); it is read before
   the first iOS submission that can reach the hosted instance (Q5).
4. **In-app purchase may come later**, by its own ADR, if web-only sign-up loses too many riders.
   A US-storefront link-out may come later the same way.

### D-6 — Cancellation and refunds

*The author's choice*, for the owner (Q4):

1. **Cancel at any time** on the web account page or the provider's portal. The plan stays active
   to the end of the paid period and does not renew. No question, no retention screen.
2. **Refunds**: a full refund on request within 14 days of the first charge **or of a yearly
   renewal**, whether or not hosted AI was used; outside that, no pro-rata refund, except where the
   law or the provider's own terms give one. The EU's 14-day withdrawal right for digital services
   is the floor, and how a merchant of record applies it is the provider's terms, read before the
   pick (Q3).
3. **A renewal reminder** by mail before each yearly renewal, with the price and the date.
4. **When a plan ends, no data is lost.** The account drops to the free limits; nothing synced is
   deleted, export and deletion keep working, and a rider over a free limit is refused new uploads,
   never stripped of old ones (ADR 0105 D-3.4). Write-ups already made stay on the device and on the
   instance.
5. **Failed payment**: `past_due` keeps the plan for the provider's retry window, then `expired`.

### D-7 — What a self-hoster sees: nothing paid

- **Payment is off unless configured.** With no provider settings in the instance's environment,
  the webhook route does not exist (it answers as an unknown route), the web account page is not
  served, and every athlete reads as having no limits and no quota from this ADR. An operator's own
  limits, if they set any, are their own settings.
- **The app shows nothing about price or plans** when connected to an instance that does not
  report a paid plan, and it learns that from the instance, not from a list of hosts.
- **No call to the project, to a payment provider or to a licence server** is made by a
  self-hosted instance. There is no licence key.
- **Self-hosters may charge their own riders** under the AGPL, as anyone may; this ADR neither
  helps nor forbids it.

### D-8 — Duties a fee brings

- **The DSA**: a paid plan makes the hosted service *"normally provided for remuneration"* more
  likely (spike 0019 left that question open for a free service). Counsel's question in ADR 0105
  Q7 includes this.
- **Consumer law**: clear pricing with tax, the withdrawal right, cancellation as easy as sign-up,
  and terms of sale, written before the first charge.
- **Privacy**: the merchant of record is named in the privacy policy, with what it receives (email,
  payment details, country) and that it is the seller.
- **`docs/cost-model.md`** gains the revenue side: the plan prices, the fee rows above with their
  dates, and the payer share as an `inferred` input, with `check:cost-model` green.

---

## Consequences

### What this enables

- The hosted service can pay for itself from a few dozen payers, and hosted AI, the only line that
  grows with use, is paid for by those who use it.
- No code is closed and no self-hoster is touched.

### What this costs, stated plainly

- **A seller's duties**: consumer law, refunds, tax through the provider, and support mail.
- **2 to 4 points more in fees** for a merchant of record than for plain Stripe, in exchange for
  not filing VAT.
- **Riders on iOS and Android cannot pay from the app**, and the app cannot tell them where to.
  Some will not find the web page.
- **A second store of personal data**, the provider's, which the privacy policy must name.
- **A webhook is a new unauthenticated entry point** on the hosted instance, guarded only by the
  provider's signature. A forged one could grant a plan, so the signature check and its test are
  the security boundary.

### Constraints this places on other work

| Work | Constraint |
|---|---|
| The entitlement and webhook | D-4; signature verified before parsing; idempotent; a test that a wrongly signed call changes nothing |
| The web account page | D-5.1: no rider data; sign-in by ADR 0105 D-2.3 |
| The merchant-of-record integration | D-5.2, D-6; the provider's refund terms read first |
| The apps | D-5.3: no price, link or purchase screen; plan state only |
| Self-hosted instances | D-7: off unless configured; a test that an unconfigured instance serves no webhook and no account page |
| `docs/cost-model.md` | D-8 |

---

## What the owner has not decided

Each has the author's recommendation, which **the owner has not given**.

1. **Q1 — The sponsorware reading (D-1.3).** That a fee for the project spending its own money on a
   rider's behalf is not a feature available only to payers. *Recommended*: accept.
2. **Q2 — The prices.** The monthly and yearly figures, currencies, and tax shown inside the price.
   *Recommended*: $3 a month and $25 a year in USD, tax included where the provider allows it.
3. **Q3 — The provider.** Paddle, Lemon Squeezy, Polar or Stripe Managed Payments. *Recommended*:
   pick on the provider's acceptance of a small US LLC, payout terms, its refund terms, its webhook
   signing, and whether it can sell to EU and UK consumers from day one; re-read the fees on the day.
4. **Q4 — Refunds (D-6.2).** *Recommended*: as drafted.
5. **Q5 — The iOS review question.** Read guideline 3.1.3(f) and (b) first-hand before the first iOS
   build that can reach the hosted instance, and decide then whether the iOS app needs in-app
   purchase. *Recommended*: web-only until a review says otherwise.
6. **Q6 — A free trial or a free quota of hosted write-ups** for free accounts. *Recommended*: a
   small free quota (for example 3 a month) so riders can see what they would pay for, if the spend
   ceiling allows it.
7. **Q7 — Supporters.** Whether donations exist beside the plan, and whether a donation unlocks
   anything (if it does, it is a sale, not a donation). *Recommended*: no donations at first.

---

## What would make this ADR wrong

- **A feature exists only on the hosted instance and only for payers.** Then it is sponsorware
  (ADR 0057 D-3.3) and D-1.3 is false.
- **A self-hosted instance calls out to a payment or licence service**, or hides a feature without
  one. Then D-7 is false.
- **A lapsed payment deletes data** or blocks export. Then D-6.4 is false.
- **A store rejects the app for lacking in-app purchase.** Then D-5.3 needs its own ADR.
