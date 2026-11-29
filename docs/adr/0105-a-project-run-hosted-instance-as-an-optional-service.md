# ADR 0105: A project-run hosted instance, as an optional service

- **Status**: **Proposed, 2026-11-29**, for the owner. It stays Proposed until the owner accepts it
  on its pull request. **D-1 to D-7 record the owner's rulings of 2026-11-29**; every other point is
  the author's and is marked *the author's choice* where it is made, and the questions the rulings
  leave open are in *What the owner has not decided*. **Nothing is built by this ADR**: the
  sub-issues of the hosted-service epic build it
- **Date**: 2026-11-29
- **Deciders**: **the owner**, in seven rulings given for this ADR on 2026-11-29 and recorded in
  Context in the author's words (they were given in conversation, not in a comment, so there is no
  verbatim text to quote; the owner's acceptance of this ADR on its pull request is the record that
  they are right). **The author** wrote the wording and drafted the engineering that the rulings do
  not settle
- **Issue**: the hosted-service epic [#3504](https://github.com/openzigs/onyourleft/issues/3504),
  *"[EPIC] The hosted On Your Left service (optional)"*, filed with this pull request; it sits beside the self-hosting epic
  [#17](https://github.com/openzigs/onyourleft/issues/17), the AI epic
  [#1092](https://github.com/openzigs/onyourleft/issues/1092) and the Operate epic
  [#2601](https://github.com/openzigs/onyourleft/issues/2601). [#790](https://github.com/openzigs/onyourleft/issues/790)
  (the project's own instance on a managed platform) is the older plan this one runs beside
- **Rests on**: a desk research report of 2026-11-29 on hosting, AI, mail and payment costs, read
  at `origin/main` `85c4aef7d`. It is not in the repository. Every price below carries the date and
  the source the report gives for it. It is not legal advice, and no lawyer has read it
- **Number**: **0105.** On 2026-11-29 `main` (`85c4aef7d`) holds no `docs/adr/` file numbered above
  0103, and `docs/agents/conventions.md` §7 gives 0104 as the next free number, which the open
  pull request [#3464](https://github.com/openzigs/onyourleft/pull/3464) claims for #3432. 0098 is
  still claimed by the open pull request [#2966](https://github.com/openzigs/onyourleft/pull/2966).
  No other open pull request adds an ADR file numbered 0104 or above. This pull request takes
  **0105** for this ADR and **0106** for
  [ADR 0106](0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md), the payment
  decision, so the next free number is **0107**
- **Supersedes**, **for the project's hosted instance only** (D-0), and only once accepted:
  - [ADR 0046](0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md)'s
    **2026-10-09 amendment** *"D-9's Share mode is withdrawn by the owner, and a hosted model runs
    only on the rider's own key"*, and point 5's *"Share mode stays withdrawn"* in its
    **2026-11-14 amendment**. D-6 below brings back D-9's Share mode, on a key the project pays
    for, with D-9's Q10 consent rule kept whole. Everywhere else both entries stand
  - [ADR 0048](0048-workouts-that-change-during-the-ride.md) **D-11**'s *"The operator's key is never used for
    a rider's job — a re-plan or a post-ride analysis"*, for re-plans, which D-6.4 counts against
    a quota on the project's key and ADR 0106 D-2 sells. Everything else in D-11 stands: a
    hosted model on a rider's own key still needs that rider's consent naming the endpoint, with
    every input masked, and the operator's key is still never used on any other instance
  - [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) **D-8**'s *"a typed
    code, and no link of any kind"* for the two mailed tokens, on the conditions of D-2.3 below
  - [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) **D-6**'s list of
    the three places a card reaches a device is **extended** by a fourth, for this one instance:
    the signed app build itself (D-2.5)
- **Does not supersede**: [ADR 0036](0036-a-self-hostable-instance-server-now.md) **D-1.4** (no
  passwords, the owner's Q12 of 2026-09-28), which ruling 2 keeps; ADR 0036 **D-3**'s four
  invariants and **D-7**, which ruling 1 keeps; [ADR 0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md)
  **D-2** and **D-3**; [ADR 0002](0002-local-first-architecture.md) **A** and **D**
- **Amends**, by a dated pointer entry appended under [ADR 0013](0013-adr-amendments.md) to each:
  ADR 0036, ADR 0046 and ADR 0047. No existing line of any of them is edited
- **Relates to**: [ADR 0002](0002-local-first-architecture.md) A and D,
  [ADR 0004](0004-privacy-and-location.md) D, [ADR 0028](0028-racing-fairness.md) D-6.4,
  [ADR 0029](0029-camera-imagery-as-a-data-class.md) D-B,
  [ADR 0031](0031-model-licences-and-the-hosted-model-hole.md) D-4,
  [ADR 0037](0037-instance-runtime-hosting-and-transport.md) D-7 and D-8,
  [ADR 0040](0040-a-history-index-on-the-riders-instance.md) D-5 and D-6,
  [ADR 0069](0069-the-instances-own-admin-pages-and-a-tls-only-admin-channel.md), and
  [spike 0019](../spikes/0019-online-safety-act-and-dsa-read-for-the-projects-instance.md)

> ## ⚠️ What this ADR decides, in one paragraph
>
> **The project runs one public instance of `apps/instance` for riders who do not run their own,
> and it stays optional.** The app never requires it, a rider with no instance loses nothing they
> have today, and anyone may run the same AGPL code themselves. Accounts stay device keys with no
> passwords; a unique username and an email address are added for signing in on a new device and
> for recovery, by a mailed code or link, and passkeys come next. Sync, history and rooms are free
> within limits; the project's hosted AI write-ups are the paid part (ADR 0106). The beta runs on
> one US-region server with invite or approval sign-up, opening later behind abuse controls. The
> project becomes an operator that can read the data riders sync to it, and its privacy policy
> says so. Hosted AI runs on a model key the project pays for, for this instance only, with a
> quota per rider and a monthly spend ceiling that raises an alarm.

---

## Context

### Why now

[ADR 0036](0036-a-self-hostable-instance-server-now.md) made `apps/instance` the deployment model
and ran the project's first instance on the owner's own machine behind a tunnel (D-7, #807). Its
D-7 left *"a paid box and the managed deploy (#790)"* to *"the owner's call when it comes"*.
[ADR 0002](0002-local-first-architecture.md) A left *"whether this project also runs a public
instance"* to *"an operations and funding decision … taken later, revocable, and with no
architectural consequence either way"*, and forbade only one thing: a reference instance becoming
**load-bearing**, so that *"the 'leaving costs a re-sync' property in decision D is what has to
keep being true."*

On 2026-11-29 the owner made that call. Most riders will not run a server, and a rider who wants
sync, a history the AI can search, or a room with friends has no instance to use today unless
someone they know runs one.

### What the owner ruled on 2026-11-29

Recorded in the author's words. Each is the basis of the decision with the same number.

1. **It stays optional.** ADR 0036 D-3's four invariants and D-7 hold: the app never requires the
   hosted instance, a rider with no instance loses nothing, and anyone may self-host the same AGPL
   code.
2. **Sign-in keeps device keys** (ADR 0036 D-1.4, Q12's *"no passwords"* stands) and adds a
   **username plus email sign-in and recovery links**, with **passkeys next**. No passwords.
3. **Free hosted sync, history and rooms within limits; paid hosted AI write-ups.** How the fee is
   taken is [ADR 0106](0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md).
4. **A US-region server for the beta**, with **invite-only or approval registration first**, open
   later behind abuse controls. **GDPR still applies to EU riders who join.**
5. **The project becomes the operator that can read synced data** (ADR 0047 D-10). The privacy
   policy must say so.
6. **Hosted AI on a project-paid model key, for this instance only**, with **per-rider quotas** and
   a **monthly spend ceiling with an alarm**. This reverses the owner's 2026-10-09 withdrawal of
   Share mode for the project's own instance only.
7. **What stays open** is listed for the owner, not decided: the model provider and EU routing, the
   web client syncing against ADR 0047 D-11, the history index on a CPU, the spend ceiling's
   numbers, moderation, counsel on the DSA, the Online Safety Act and health-data consent, and
   keeping ADR 0002 A true when most riders use the hosted instance.

### What the server already does, read at `origin/main` on 2026-11-29

- **It is one instance for many athletes.** `apps/instance/src/config.ts` §`RegistrationMode` is
  `'open' | 'approval' | 'invite' | 'closed'`; moderation, suspension, appeals, account export and
  deletion (#35), per-address sign-in limits, and the cross-athlete scoping tests
  (`sql-store.scoping.test.ts`) all exist. A hosted service is one larger instance with a wider
  registration mode, not a rewrite.
- **It runs as one Node program on one SQLite file**, published as a signed Docker image for
  `linux/amd64` and `linux/arm64` (ADR 0037's 2026-11-18 entry). The only compose file is
  `apps/instance/deploy/home/`, built around a tunnel or a tailnet.
- **An account is a set of device keys and ten recovery codes** (`src/auth/identity.ts`). A
  display name exists; a unique username does not.
- **Email recovery is built and not wired.** `RecoveryMailer` (`src/auth/identity.ts`) is supplied
  by the operator, and `instance.ts` hands the identity service none, so the recovery-email routes
  answer `not_found` on every running instance. Each mail carries a typed code and no link
  (`src/auth/recovery-mail.ts`, ADR 0047 D-8).
- **WebAuthn exists for the admin pages** (`src/admin/webauthn.ts`, ADR 0069), not for riders.
- **The AI agent runs on an OpenAI-compatible endpoint** with fixed walls (24 model calls, 16 tool
  calls, ten minutes, 40 000 tokens; ADR 0046 D-7 and its 2026-10-08 entry). A hosted job runs only
  on the rider's own key, under their consent naming the endpoint (ADR 0046's 2026-10-09 and
  2026-11-14 entries). The history index needs a **local** embedding model (ADR 0040 D-5, D-6).
- **Abuse controls are per address and in memory.** There is no proof-of-work, no CAPTCHA, and no
  per-account storage or AI quota.

### What it costs, from the research report (prices read 2026-11-29 unless marked)

| Line | 100 riders | 1,000 riders | Source given |
|---|---|---|---|
| A plain VPS with a disk (Hetzner CAX11 / CAX21; OVH VPS-1 / VPS-2) | about $5 to $8 a month | about $9 to $14 | ovhcloud.com/en/vps, 2026-11-29; Hetzner from secondary price trackers dated 2026-10-12 and 2026-11-10, because Hetzner's own page renders prices client-side |
| Rider data | 1 to 2.5 GB after a year | 8 to 25 GB | 22,691 bytes per recorded hour, measured (`docs/cost-model.md`); the 150 KB per hour for the kept original file is the report's assumption |
| Off-box backups | $0 under 10 GB | about $0.25 | Cloudflare R2 $0.015/GB-month with 10 GB free, developers.cloudflare.com/r2/pricing, 2026-11-29 |
| Mail | $0 | $0 to $1 | Amazon SES $0.10 per 1,000, aws.amazon.com/ses/pricing; Resend 3,000 a month free, resend.com/pricing; both 2026-11-29 |
| Hosted AI, every ride written up, a tool-using run (about 12,000 in / 1,500 out, the report's estimate) | about $0.80 a month | about $8 | about $2 per 1,000 write-ups on the cheapest capable models listed on openrouter.ai and platform.claude.com on 2026-11-29. **No hosted model has been run against this agent** |

The measured write-up (template version 2, one turn, no tool call) is about 1,733 tokens in and 309
out (`apps/instance/tools/results/write-up/write-up-v2-20261119T153118Z.json`). The run's hard
ceiling of 40,000 tokens costs about $4 to $6 per 1,000 on the same models. **The money is small.
The duties are not**: open sign-up makes the project the operator of an online service holding
location and health data.

---

## Decision

### D-0 — What "the hosted instance" is, and the scope of every supersession here

**The hosted instance** is one deployment of `apps/instance`, run and paid for by the project, on a
host the project rents, for riders who do not run their own. It is an instance like any other: the
same image, the same AGPL source offered at `GET /source` (ADR 0036 D-6), the same API, and the
same rules. Where a rule below differs, it says *"on the hosted instance"*, and **no rule in this
ADR reaches a self-hosted instance unless it says so**. The home instance of #807 is not the hosted
instance.

### D-1 — It stays optional, and ADR 0036 D-3 and D-7 hold (ruling 1)

1. **No path in the app requires it.** A rider who never connects to an instance, or who connects
   to one they run, has every feature they have today. ADR 0036 D-3 (a) to (d) are unchanged, and
   `apps/web/src/privacy/no-network.test.ts` still admits one module for instance traffic. ADR
   0046's one exception (no instance, no write-up) is unchanged: a rider who wants a write-up and
   will not use the hosted instance runs their own.
2. **It is never the default.** The app does not connect to it by itself, does not pre-select it,
   and sends it nothing until the rider chooses it and presses *Connect*, as the privacy policy
   says of every instance today. *The author's choice*: it is offered as one named choice on the
   Instance screen beside *"my own instance"*, so that riders can find it (Q8 asks whether that is
   allowed).
3. **Self-hosting needs no bill.** ADR 0057 D-2 binds: nothing a self-hoster runs requires a paid
   service, the hosted instance's code paths for payment and quotas are off on an instance that
   does not configure them (ADR 0106 D-7), and no feature is held back from the source.
4. **Leaving costs a re-sync** (ADR 0002 A and D). The device copy stays canonical (ADR 0036 D-3
   (b) and (c)); account export (#35) and deletion work on the hosted instance as on any other; and
   a rider who moves to another instance re-syncs from the device. A change that made the hosted
   copy the only copy of anything, or made moving harder than re-syncing, is a change to this ADR.
5. **The project's paid box is the owner's call under ADR 0036 D-7, made.** D-7's *"No issue may
   take a paid service as a prerequisite"* binds every rider-facing, recording and self-hosting
   path (ADR 0057 D-2). An issue whose work is the hosted instance itself (its deploy, its mailer,
   its model key, its payment provider) may take the project's hosting bill as a prerequisite,
   because that bill is the thing being built; no other issue may.

### D-2 — Accounts: device keys, a username, an email address, and passkeys next (ruling 2)

1. **Device keys stay the account.** ADR 0036 D-1.4 stands: no passwords, an account is its device
   keys with one-time recovery codes, and every sealed request is signed by a device key (ADR 0047
   D-8). Nothing here adds a password, a password hash or a password reset.
2. **A username, unique on the instance**, chosen at registration on the hosted instance and
   changeable later. *The author's choice* of its rules, for the build issue to refine: 3 to 30
   characters of lower-case letters, digits, `-` and `_`, compared case-folded, with a reserved
   list (project and staff words, `admin`, `moderator`, `support` and the like). **It is a sign-in
   name, not a public name**: other riders see the display name, as today, and the username is
   never in a room, a leaderboard or a public page. A username lookup answers the same whether or
   not the name exists, so it cannot be used to enumerate accounts (sign-up's *"that name is
   taken"* is the one exception, and it is rate-limited). On a self-hosted instance the username is
   optional and off by default.
3. **Email sign-in and recovery, by a mailed code and, on the hosted instance, a link.** An
   established recovery address (ADR 0047 D-8: confirmed, and past its 7-day hold) may add a
   device key to its account on a new device: that is what *"sign in by email"* means here, and it
   is the existing recovery-by-email route with its rules kept. **Every mail still carries the
   typed code.** On the hosted instance a mail may **also** carry a link, which **supersedes ADR
   0047 D-8's "no link of any kind" for the hosted instance only, on these conditions**, each *the
   author's choice* drawn from D-8's own reasons:
   - **TLS ends on the project's own box.** No proxy or edge that terminates TLS sits in front of
     the hosted instance, so the reason D-8 gives (*"a rider who opened it would send the token
     through the tunnel in plaintext"*) does not arise. If the hosted instance is ever put behind
     such an edge, links stop and the typed code alone remains.
   - **The link is an `https:` URL on the hosted instance's own origin**, verified for the app as
     an Android App Link and an iOS Universal Link. **A custom URL scheme stays refused**, for D-8's
     RFC 8252 reason.
   - **A link opened in a browser never redeems the token.** The page it opens shows the code and
     says to type it into the app, and offers nothing else; only the app redeems a token, inside a
     sealed request signed with a key of its own (ADR 0047 D-7, D-8). The one other use is the web
     account page of ADR 0106 D-5, which uses a **separate billing token**: single-use, scoped to
     billing only (it can never add a device key or recover an account), and redeemed **only by a
     POST** from the page's own button, never by a GET, so a mail scanner that prefetches the link
     neither spends the token nor is handed a session. The page holds no rider data.
   - **The token is single-use and short-lived**, as today (30 minutes for recovery, 24 hours for
     confirming an address), and every rule ADR 0047 D-8 gives the mailed tokens (the 7-day hold,
     the voiding on removal, the re-check at redemption) applies to a link's token unchanged.
4. **Passkeys next**, as their own build issue after the beta: a rider's passkey becomes one more
   way to add a device key on a new device, and to sign in to the web account page, reusing
   `src/admin/webauthn.ts` (ADR 0069). A passkey is not a password and does not reopen Q12.
5. **The hosted instance's card ships in the signed app** (an extension of ADR 0047 D-6, for this
   one instance). A rider joining the hosted instance has no box to read `operator instance-key
   show` from and no friend's device to scan, so D-6's three sources do not reach them. **The
   card of the hosted instance (`oyl-instance:<origin>#<fingerprint>`) is compiled into each signed
   app build**, for D-11's reason: the code ships inside the signed app rather than from an edge
   that could serve other code. The app pins from it exactly as from a scanned card. A planned
   rotation of the hosted instance's identity key is endorsed (ADR 0047 D-5) and ships in the next
   build; a compromise (`rotate-identity --compromised`) needs a new app build, which is the
   out-of-band channel D-10 says a compromise needs. *The author's choice*, and Q2.
6. **Who can take over an account, stated plainly.** Email sign-in makes a rider's mailbox a way
   into their account, as email recovery already is wherever it is enabled: whoever reads the mail
   can add a device key. The account-change notices of ADR 0047 D-8 tell every other device, and
   the 7-day hold on a new address stands. The app says this where a rider adds an address.

### D-3 — What is free and what is paid (ruling 3)

1. **Free on the hosted instance, within limits**: an account, sync of rides and what goes with
   them, the history index (where D-9 Q4 allows it), rooms, export and deletion.
2. **Paid**: hosted AI write-ups on the project's key (D-6), and higher limits. How it is sold, and
   why that is a fee for service and not sponsorware, is
   [ADR 0106](0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md).
3. **The limits are settings, not code paths.** A storage limit per rider, a ride count per month,
   rooms per day and a write-up quota are each one setting of the hosted instance. On a self-hosted
   instance every limit is unset, which means none (ADR 0106 D-7). *The author's choice* of the
   first figures is in Q5; none is decided.
4. **A rider over a limit never loses data.** A limit refuses a new upload with an app sentence; it
   never deletes a ride, never deletes the device copy (ADR 0036 D-3 (b)), and never blocks export
   or deletion. A payment that lapses lowers the limits and leaves the data (ADR 0106 D-6).

### D-4 — Region, registration and who may join (ruling 4)

1. **One US-region server for the beta**: a plain Linux VPS with a persistent disk, running the
   signed image, with TLS on the box (D-2.3), SQLite, the existing backup service, and an off-box
   copy to S3-compatible object storage. The research report lists hosts that fit as they are; the
   host is the owner's to pick (Q1) and is not named here. ⚠️ **A VPS deploy variant does not exist
   yet**: the only compose file is the home one. Its build issue owes a **performed** restore, as
   #52 and #791 already require of any deploy.
2. **Registration is `invite` or `approval` first** (`RegistrationMode`), and `open` only after the
   abuse controls of D-4.3 and the legal pages of D-8 exist. Moving to `open` is the owner's call
   and is recorded on the epic.
3. **Abuse controls before `open`**: sign-up and sign-in limits that survive a restart (today's are
   in memory), a cost to automated sign-up (proof-of-work or a CAPTCHA that sends nothing to a
   third party, *the author's choice*; which one is the build issue's), per-account storage and AI
   quotas (D-3.3, D-6.4), and a confirmed email before the first sync.
4. **Adults only**, as rooms are today (the owner's Q5 of 2026-09-28: 18+ self-declaration and
   approval registration). ⚠️ Spike 0019 found that **an 18+ tick box is not age assurance** under
   the UK Online Safety Act (s.35(2), s.230(4)); that is for counsel (Q7).
5. **GDPR applies to EU riders who join** (Art. 3(2), offering a service to people in the Union),
   wherever the server is. So: heart rate and power treated as health data, with explicit consent
   before the first sync (Art. 9(2)(a)); a processing agreement with the host, the mail service
   and the model service; breach handling; and the rights the instance already serves (export,
   deletion). Whether a US-region server also needs an EU representative (Art. 27) or a transfer
   mechanism for any processor is for counsel (Q7).

### D-5 — The project is an operator that can read synced data, and says so (ruling 5)

ADR 0047 D-10 already says it: *"Nothing in this ADR protects against the operator or the box. End-
to-end means device-to-instance, not device-to-device."* On the hosted instance **the operator is
the project**, so the project can technically read every ride, heart rate, route, goal, note and
masking list a rider syncs, and every job's input and result. Sealing protects the path between the
device and the box, not the box.

1. **The privacy policy says this in its short version**, in plain words, before a rider connects,
   and the hosted instance's sign-up screen links to it. Its build issue drafts the words for the
   owner; they are not fixed here.
2. **What the project does with that access** is written as rules the policy states: no reading of
   a rider's data except to run the service they asked for, to answer their own request, or under a
   legal duty; no sale, no advertising, no training of any model on rider data; access to the box
   by the owner and named staff only, through the operator command and ADR 0069's admin pages, each
   action in the operator log (ADR 0046's 2026-11-14 entry, point 9).
3. **Location rules are unchanged**: no coordinate in any log, error or message (ADR 0004 D,
   `CLAUDE.md` §6), privacy-zone trims before upload (ADR 0004), and masking before a hosted job
   (ADR 0046 D-10).

### D-6 — Hosted AI on a project-paid key, for this instance only (ruling 6)

1. **Share mode returns on the hosted instance.** ADR 0046 D-9's *"Share: the operator sets one
   key, and every permitted rider's analysis uses it"* applies on the hosted instance, with a key
   the project pays for. This **supersedes, on the hosted instance only, ADR 0046's 2026-10-09
   entry and point 5's "Share mode stays withdrawn" of its 2026-11-14 entry** (D-0). Both stand
   everywhere else, and ADR 0046 gains a dated pointer entry here rather than an edit (ADR 0013).
2. **Q10's consent rule is kept whole.** A hosted job on the project's key runs only for an
   athlete whose own hosted consent is recorded on the instance and **names the endpoint**;
   changing the endpoint withdraws every rider's consent to it; rotating the key at the same
   endpoint does not. ADR 0029 D-B and ADR 0031 D-4 are reconciled with Share mode as their
   2026-10-07 amendments already record. The consent text is drafted for the owner by its build
   issue, and names the service the request goes to.
3. **Who may use it**: a rider whose account carries the paid entitlement (ADR 0106 D-4), within
   their quota. *The author's choice*: a free rider on the hosted instance may still bring their own
   key, under ADR 0046's bring-your-own rules, which is what keeps the write-up itself available
   without paying (ADR 0106 D-2). The 2026-11-14 entry's switch for other riders keeps covering the
   instance's local model only.
4. **A quota per rider and a ceiling per month.** Each entitled rider has a monthly quota of hosted
   write-ups (and re-plans, counted apart); the instance has a **monthly spend ceiling** across all
   riders, counted from each job's reported tokens at the configured price. A job that would pass
   the rider's quota or the ceiling is refused **before a key is read**, with an app sentence, and
   ADR 0046 D-7's per-run walls still bound each job. The provider's prepaid balance is a second,
   hard cap.
5. **An alarm that has fired.** The operator is alerted at set shares of the ceiling (*the
   author's choice*: 50%, 80% and 100%) by a channel that does not depend on the instance being
   healthy. The alarm is **proven by breaching a low threshold** on the real deployment before the
   paid tier opens, as `docs/cost-model.md` §"There is no budget alarm" asks of any public instance:
   *"an alarm nobody has triggered is a configuration and not an alarm."*
6. **The repository still names and recommends no model** (ADR 0046's 2026-11-14 entry, point 8;
   ADR 0031 D-4). The hosted instance's provider and model are its operator's settings, and the
   privacy policy and the consent name the service, because a rider agrees to a place. No vendor is
   named in source.
7. **For this instance only.** Whether a self-hoster's operator may turn Share mode back on for
   their own riders is not decided here (Q3). Until it is, the setting that offers the operator's
   key to other riders is read only where the instance's configuration declares itself the
   hosted instance, and its build issue says how that is configured and tested.

### D-7 — What a rider sees

- **On the Instance screen**: the hosted instance as one named choice (D-1.2), with one sentence
  saying who runs it and that the project can read what is synced to it, and a link to the policy.
- **At sign-up**: a username, an email address and its confirmation, the 18+ declaration, and the
  explicit consent to health data (D-4.5). Recovery codes as today.
- **For AI**: the consent naming the service (D-6.2), and the rider's remaining quota.
- **Nothing about price inside the app at first** (ADR 0106 D-5).

### D-8 — Legal pages and paperwork before `open`

Before registration opens to the public (D-4.2), the hosted instance has: a privacy policy section
for it (D-5), terms of service, the notice page and statement-of-reasons flow that already exist,
the UK Online Safety Act illegal-content and children's-access assessments
([`docs/moderation/`](../moderation/illegal-content-risk-assessment.md) holds drafts), and the DSA
points of spike 0019 answered by counsel. #1750 asks counsel about DSA trader status for the App
Store; a fee (ADR 0106) makes *"normally provided for remuneration"* more likely, so the hosted
service's own position is asked with it (Q7).

### D-9 — How this relates to earlier ADRs

| ADR | What happens |
|---|---|
| [0002](0002-local-first-architecture.md) A, D | Applied: the project runs a public instance, which A left open, and D's *"leaving costs a re-sync"* is D-1.4. No amendment |
| [0036](0036-a-self-hostable-instance-server-now.md) D-1.4, D-3, D-7 | D-1.4 and D-3 kept; D-7's owner's call made (D-1.5). A dated pointer entry |
| [0046](0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) | Its 2026-10-09 entry and 2026-11-14 point 5 superseded on the hosted instance only (D-6); Q10 consent kept. A dated pointer entry |
| [0048](0048-workouts-that-change-during-the-ride.md) D-11 | The operator's key is never used for a rider's re-plan: superseded on the hosted instance only, for re-plans on the project's key within D-6.4's quota and ceiling; the rider-consent and masking rules kept. A dated pointer entry |
| [0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-6, D-8, D-10, D-11 | D-8's no-link rule superseded on the hosted instance on D-2.3's conditions; D-6 extended by the card in the app (D-2.5); D-10 applied (D-5); D-11 unchanged (Q4). A dated pointer entry |
| [0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md) D-2, D-3 | Applied as written; ADR 0106 says why a fee for the hosted service is within them |
| [0040](0040-a-history-index-on-the-riders-instance.md) D-5, D-6 | Unchanged; whether the hosted box runs the embedding model on a CPU is Q4 |
| [0028](0028-racing-fairness.md) D-6.4 | Unchanged: a **public** room still waits on moderation and identity; rooms on the hosted instance are private rooms until then |

---

## Consequences

### What this enables

- Riders who will never run a server can sync, keep a searchable history, ride in rooms with
  friends and, if they pay, get write-ups, without anyone they know running a box.
- The self-hosting path is unchanged and is the same code. The hosted instance is also the
  largest test the self-hosted code will get.

### What this costs, stated plainly

- **The project holds other people's location and health data**, in one place, readable by the
  project. One breach of the box is a breach of every hosted rider's synced history. The device
  copy survives (D-1.4); the confidentiality does not.
- **Legal duties.** GDPR for EU riders, the Online Safety Act for UK riders (no size threshold),
  possibly the DSA, and consumer law once a fee is charged. None of these is answered by this ADR;
  D-8 lists what must exist before `open`.
- **Money, small but real**: about $10 to $40 a month for 100 to 1,000 riders with AI included
  (the report's figures), and a monthly bill the project, not a rider, owes.
- **One box is one point of failure.** An outage costs hosted riders reachability, never history
  (ADR 0036 D-3 (b)).
- **A reversal the owner made on 2026-10-09 is undone for one instance.** Two rule sets for
  hosted AI now exist, and a reviewer must know which instance a change is for (D-0, D-6.7).
- **A popular hosted instance is the load-bearing reference instance ADR 0002 A warns of.** D-1.4
  is the guard, and Q9 asks whether more is needed.
- **Email becomes a way into an account** (D-2.6).

### Constraints this places on other work

| Work | Constraint |
|---|---|
| The VPS deploy variant | TLS on the box (D-2.3), a performed restore, off-box backups |
| The mailer | Behind `RecoveryMailer`; every mail carries the typed code; a link only on D-2.3's conditions |
| Username and email sign-in | D-2.2 and D-2.3; ADR 0047 D-8's rules on every mailed token |
| Passkeys | D-2.4; reuse ADR 0069's WebAuthn module |
| The hosted card in the app | D-2.5; a test that the app pins from the compiled card and refuses a mismatch |
| Project-paid model | D-6.1 to D-6.3, D-6.6, D-6.7; consent naming the service |
| Quotas and ceiling | D-3.3, D-3.4, D-6.4, D-6.5; the alarm proven by a breach |
| Abuse controls | D-4.3 before `open` |
| Legal pages | D-4.5, D-5, D-8 |
| `docs/cost-model.md` | Gains the hosted lines and ADR 0106's revenue side, with `check:cost-model` green |

---

## What the owner has not decided

Each has the author's recommendation, which **the owner has not given**.

1. **Q1 — The model provider and EU routing.** Which OpenAI-compatible service the project's key
   is at, and whether EU riders' jobs must go to a service that processes in the EU (the report
   notes OpenRouter's EU in-region routing needs its Business plan, at 8% on credit). *Recommended*:
   pick after the measurement issue runs the agent with tool calls against two or three hosted
   models, with no-training and short-retention terms required in the processing agreement. The
   host for the box is picked the same way.
2. **Q2 — The hosted card in the app (D-2.5).** *Recommended*: accept it; there is no other source
   a new rider can pin from without weakening ADR 0047 D-6.
3. **Q3 — Share mode for self-hosters.** May a self-hosted operator turn it back on? *Recommended*:
   not now; revisit after the hosted beta, because the 2026-10-09 withdrawal was the owner's for
   every instance.
4. **Q4 — The web client and the history index.** (a) Whether a web build loaded from the hosted
   instance's website may sync, against ADR 0047 D-11's rule that sealed features are offered only
   in the native apps and in loopback or installed web builds. *Recommended*: no for the beta, the
   native apps only. (b) Whether the history index's embedding model runs on the box's CPU.
   *Recommended*: measure it on the beta box; off until measured.
5. **Q5 — The numbers.** The monthly spend ceiling, the per-rider write-up quota, storage per rider
   and room limits. *Recommended starting point*, for the owner to change: a ceiling of $50 a
   month, 30 hosted write-ups a month per paying rider, 2 GB of storage per free rider.
6. **Q6 — Moderation.** Who moderates the hosted instance, and the response times the Online Safety
   Act duties need (spike 0019: the 48-hour intimate-image takedown). *Recommended*: the owner as
   moderator with one deputy for the invite-only beta; staffing before `open`.
7. **Q7 — Counsel.** On the DSA (whether it applies, Art. 13's representative), the Online Safety
   Act (age assurance), GDPR for a US-region box (Art. 9 consent wording, Art. 27, processor
   transfers), and consumer law for a paid plan. *Recommended*: before `open`, folded into #1750's
   request.
8. **Q8 — Offering it in the app.** May the Instance screen offer the hosted instance as a named
   choice (D-1.2), or must a rider type its address? *Recommended*: a named choice, never
   pre-selected.
9. **Q9 — Keeping ADR 0002 A true.** If most riders use the hosted instance, is *"leaving costs a
   re-sync"* enough? *Recommended*: yes, plus a tested *"move to another instance"* flow in the app
   once a second public instance exists, and a published export format.
10. **Q10 — Email links (D-2.3).** Accept the link on the hosted instance on D-2.3's conditions, or
    keep the typed code alone everywhere? *Recommended*: accept, with the typed code always in the
    mail.

---

## What would make this ADR wrong

- **A feature that works with no instance starts to need the hosted one.** Then D-1.1 was ignored;
  `no-network.test.ts` is where it shows.
- **The hosted copy becomes the only copy** of anything a rider made, or moving away costs more
  than a re-sync. Then ADR 0002 A's warning came true (D-1.4).
- **The hosted instance is put behind an edge that terminates TLS** while mails carry links. Then
  D-2.3's first condition is false and links must stop.
- **The spend ceiling is passed without the alarm firing.** Then D-6.5 was a configuration, not an
  alarm.
- **Counsel finds a duty the project cannot meet** at this size. Then `open` waits, and the
  invite-only beta may be all there is.

## What checks it

Nothing mechanical checks D-0 to D-8 today. The tests owed are named in *Constraints*: the compiled-card
pin, the quota and ceiling refusals before a key is read, the alarm breach, and the link page that
never redeems a token.
