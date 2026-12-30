# ADR 0105: A project-run hosted instance, as an optional service

- **Status**: **Accepted (2026-11-29)**, by the owner, who on 2026-11-29 answered six of its open
  questions (Context, *The owner's answers of 2026-11-29*) and accepted it. **D-1 to D-6 record
  the owner's seven rulings of 2026-11-29**, and **D-1.6, D-3.3, D-4.6, D-6.4, D-6.5 and D-8.1
  record the owner's answers** of the same day; D-0, D-7, D-8's list and D-9 are the author's
  synthesis, and every other point is the author's and is marked *the author's choice* where it is
  made. **Still open**, and not accepted by that acceptance, are the questions listed in *What the
  owner has not decided*: Q1 (model provider and EU routing), Q2 (the card compiled into the app,
  D-2.5), Q3 (Share mode for self-hosters), Q4(b) (the history index on a CPU), the rest of Q5
  (room and ride limits, and a paying rider's storage), Q8 (the named choice in the app), Q9
  (keeping ADR 0002 A true) and Q10 (mail links, D-2.3). D-2.3's link and D-2.5's compiled card
  are the author's proposals, and are not built until Q10 and Q2 are answered: until Q10 is, a
  mail carries the typed code alone. **Nothing is built by this ADR**: the sub-issues of the
  hosted-service epic build it
- **Date**: 2026-11-29
- **Deciders**: **the owner**, in seven rulings given for this ADR on 2026-11-29 and in answers to
  its open questions given the same day, all recorded in Context in the author's words (they were
  given in conversation, not in a comment, so there is no verbatim text to quote; the owner's
  acceptance of this ADR is the record that they are right). **The author** wrote the wording and
  drafted the engineering that the rulings do not settle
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
    a rider's job — a re-plan or a post-ride analysis"*, for re-plans and post-ride analyses, which D-6.4 counts
    against a quota on the project's key and ADR 0106 D-2 sells. Everything else in D-11 stands: a
    hosted model on a rider's own key still needs that rider's consent naming the endpoint, with
    every input masked, and the operator's key is still never used on any other instance
  - [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) **D-8**'s *"a typed
    code, and no link of any kind"* for the two mailed tokens, on the conditions of D-2.3 below,
    once Q10 accepts the link
  - [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) **D-6**'s list of
    the three places a card reaches a device is **extended** by a fourth, for this one instance:
    the signed app build itself (D-2.5), once Q2 accepts it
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
> quota per rider (30 write-ups a month for a paying rider) and a spend ceiling of $50 a month in
> all, hosting included, that raises an alarm before it is reached. Sync is from the native apps
> only at first.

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

### The owner's answers of 2026-11-29

Later the same day the owner answered six of the questions this ADR had left open, and accepted
it. Recorded in the author's words, each as an owner ruling, with the decision it became:

8. **The spend ceiling is $50 a month in total, hosting plus model**, with an alarm before it is
   reached (was Q5; D-6.4, D-6.5).
9. **30 hosted AI write-ups a month per paying rider** (was Q5; D-6.4).
10. **2 GB of storage per rider** (was Q5; D-3.3).
11. **During the invite-only beta the project's owner moderates the hosted instance**, and who
    moderates is revisited before open sign-up (was Q6; D-4.6).
12. **Counsel reviews the privacy policy and the legal duties before the paid plan takes any
    money.** The free invite-only beta may launch on the project's own policy (was Q7; D-8.1).
13. **Sync from the native apps only at first.** ADR 0047 D-11 is unchanged, and a build loaded
    from a website does not sync with the hosted instance (was Q4(a); D-1.6).

ADR 0106's answers of the same day (price, provider, free write-ups, refunds) are in that ADR.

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
6. **Sync from the native apps only at first** (answer 13). ADR 0047 D-11 is unchanged: sealed
   features, sync among them, are offered only in the native apps and in loopback or installed web
   builds, and a web build loaded from a website, the hosted instance's own included, does not
   sync with it. Changing that is a change to ADR 0047 D-11 and needs its own ADR.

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
   taken"* is the one exception, and it is rate-limited). **That exception is a trade-off, stated
   plainly**: the availability answer tells anyone who asks which usernames exist, and a rate limit
   per address slows that and does not close it. Because the username is a sign-in name, a list of
   real ones is a list of accounts to send recovery mail to, as mail-bombing or as a phishing
   pretext. It is accepted for the invite-only beta, where only an invited or approved person
   reaches sign-up; before `open`, the abuse controls of
   [#3514](https://github.com/openzigs/onyourleft/issues/3514) cover the availability check itself
   (limits that survive a restart, per address and per account, and the sign-up cost of D-4.3), not
   only sign-up and sign-in. On a self-hosted instance the username is optional and off by default.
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
   - **A link opened in a browser never redeems a recovery or confirmation token.** The page it
     opens shows the code and says to type it into the app, and offers nothing else; only the app
     redeems those tokens, inside a sealed request signed with a key of its own (ADR 0047 D-7,
     D-8).
   - **The web account page of ADR 0106 D-5 is the one thing a browser signs into, and it has its
     own token.** A **separate billing token**, minted only for that page: single-use, short-lived,
     and **scoped to billing only**, so it can never add a device key, recover an account, confirm
     an address or reach a sync, history or analysis route. It is **redeemed only by a POST** from
     the page's own button, **never by the GET** that opening the link makes, so a mail scanner
     that prefetches the link neither spends the token nor is handed a session. The rider may
     instead type the mail's billing code into the page, which the same POST redeems. The page
     holds no rider data.
   - **The token travels in the URL fragment** (`#…`), never in the path or the query, on every
     link a mail carries, so it is not sent to the server by the GET and lands in no access log or
     proxy log; the page's own script reads it from the fragment. Every page a link opens, the
     account page included, sends **`Referrer-Policy: no-referrer`** and **`Cache-Control:
     no-store`**, and **loads no third-party resource** (no font, script, image or analytics from
     another origin), so the token reaches nobody else through a referrer, a cache or a request.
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
   out-of-band channel D-10 says a compromise needs. **What an old build does after a
   compromise**: the new build alone does not close the hole, because every installed build stays
   pinned to the compromised key until its rider updates, and store review adds days to that. So
   on a compromised rotation the hosted instance **refuses every sealed request from a build below
   a minimum version**, the first build carrying the new card, with an app sentence that says to
   update the app. That needs each sealed request to name the build it comes from, which the card's
   build issue (#3510) adds if it is not there. An old
   build therefore stops syncing with the real instance at once. It can still be fooled by
   whoever holds the compromised key **and** can also answer for the hosted instance's origin over
   TLS, which the refusal does not prevent; that window lasts until the rider updates, and the
   operator's breach notice (D-4.5) says so. *The author's choice*, and Q2.
6. **Who can take over an account, stated plainly.** Email sign-in makes a rider's mailbox a way
   into their account, as email recovery already is wherever it is enabled: whoever reads the mail
   can add a device key. The account-change notices of ADR 0047 D-8 tell every other device, and
   the 7-day hold on a new address stands. The app says this where a rider adds an address.

### D-3 — What is free and what is paid (ruling 3)

1. **Free on the hosted instance, within limits**: an account, sync of rides and what goes with
   them, the history index (where Q4(b) under *What the owner has not decided* allows it), rooms,
   export and deletion.
2. **Paid**: hosted AI write-ups on the project's key (D-6), and higher limits. How it is sold, and
   why that is a fee for service and not sponsorware, is
   [ADR 0106](0106-paying-for-the-hosted-service-a-fee-buys-service-never-code.md).
3. **The limits are settings, not code paths.** A storage limit per rider, a ride count per month,
   rooms per day and a write-up quota are each one setting of the hosted instance. On a self-hosted
   instance every limit is unset, which means none (ADR 0106 D-7). **The first figures, the
   owner's answers of 2026-11-29**: **2 GB of storage per rider** (answer 10), **30 hosted
   write-ups a month per paying rider** (answer 9, D-6.4), and the free write-ups of ADR 0106 D-2.
   The ride count per month, the room limits, and whether a paying rider's storage is higher than
   2 GB and by how much, are still Q5.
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
   the UK Online Safety Act (s.35(2), s.230(4)); that is for counsel (D-8.1).
5. **GDPR applies to EU riders who join** (Art. 3(2), offering a service to people in the Union),
   wherever the server is. So: heart rate and power treated as health data, with explicit consent
   before the first sync (Art. 9(2)(a)); a processing agreement with the host, the mail service
   and the model service; breach handling; and the rights the instance already serves (export,
   deletion). Whether a US-region server also needs an EU representative (Art. 27) or a transfer
   mechanism for any processor is for counsel (D-8.1).
6. **Moderation: the project's owner during the invite-only beta** (answer 11), through the
   existing sealed moderation routes, the notice page and the statement-of-reasons flow, with the
   Online Safety Act's response times (spike 0019: the 48-hour intimate-image takedown) as the
   owner's to meet. **Who moderates is revisited before registration opens** (D-4.2): moving to
   `open` waits on that answer as well as on D-4.3 and D-8.

### D-5 — The project is an operator that can read synced data, and says so (ruling 5)

ADR 0047 D-10 already says it: *"Nothing in this ADR protects against the operator or the box. End-
to-end means device-to-instance, not device-to-device."* On the hosted instance **the operator is
the project**, so the project can technically read every ride, heart rate, route, goal, note and
masking list a rider syncs, and every job's input and result. Sealing protects the path between the
device and the box, not the box.

1. **The privacy policy says this in its short version**, in plain words, before a rider connects,
   and the hosted instance's sign-up screen links to it. Its build issue
   ([#3515](https://github.com/openzigs/onyourleft/issues/3515)) drafts the words for the owner;
   they are not fixed here. **Two sentences of `docs/privacy-policy.md` as it stands become untrue
   or inexact on the hosted instance**, and that issue rewrites both (and any copy of them the app
   carries):
   - *"the operator's key is never used for you"* (under the third thing a rider can agree to): on
     the hosted instance the project's key is used for a paying rider and for a new account's free
     write-ups (D-6.3);
   - "nothing is sent to any instance until you type its address and press *Connect*" (under
     *If you connect the app to an instance*): a rider may choose the hosted instance from a named
     choice instead of typing its address (D-1.2, Q8). Nothing is still sent until they press
     *Connect*, and the sentence must keep saying so.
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
2. **ADR 0046 Q10's consent rule is kept whole.** A hosted job on the project's key runs only for an
   athlete whose own hosted consent is recorded on the instance and **names the endpoint**;
   changing the endpoint withdraws every rider's consent to it; rotating the key at the same
   endpoint does not. ADR 0029 D-B and ADR 0031 D-4 are reconciled with Share mode as their
   2026-10-07 amendments already record. The consent text is drafted for the owner by its build
   issue, and names the service the request goes to.
3. **Who may use it**: a rider whose account carries the paid entitlement (ADR 0106 D-4), within
   their quota, and a new hosted account for its **3 free write-ups, given once** (ADR 0106 D-2,
   the owner's answer of 2026-11-29), which count against the spend ceiling like any other job.
   *The author's choice*: a free rider on the hosted instance may still bring their own
   key, under ADR 0046's bring-your-own rules, which is what keeps the write-up itself available
   without paying (ADR 0106 D-2). The 2026-11-14 entry's switch for other riders keeps covering the
   instance's local model only.
4. **A quota per rider and a ceiling per month** (answers 8 and 9). Each paying rider has a
   monthly quota of **30 hosted write-ups**; re-plans are counted apart, and their quota is still
   Q5. The instance has a **monthly spend ceiling of $50 in total, hosting plus model**: the
   month's hosting bill (the box, storage, backups and mail) is a setting of the hosted instance,
   and what is left of the $50 after it is what hosted AI may spend that month. A job that would
   pass the rider's quota or the ceiling is refused **before a key is read**, with an app sentence,
   and ADR 0046 D-7's per-run walls still bound each job.
   - **Admission reserves the worst case.** Whether a job will pass the ceiling cannot be known
     before it runs, and several jobs admitted near the ceiling could each pass the check and
     overshoot it together. So admitting a job **reserves its worst case** against the month's
     spend and the rider's quota at once, in one transaction: ADR 0046 D-7's 40,000-token wall,
     priced at the configured price (every token at the higher of the input and output rates). A
     job whose reservation would pass the ceiling is refused. When the job ends, finished or not,
     the reservation **settles to the job's reported tokens** at the configured price, and the
     difference is released. The ceiling is then a bound, not a count kept afterwards.
   - The provider's prepaid balance stays a second, hard cap.
5. **An alarm that has fired, before the ceiling is reached** (answer 8). The operator is alerted
   at set shares of the ceiling (*the author's choice*: 50% and 80%, then 100%), so the alarm fires
   before the ceiling refuses anything, by a channel that does not depend on the instance being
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
- **For AI**: the consent naming the service (D-6.2), and the rider's remaining quota (the free
  write-ups of a new account, or a paying rider's month).
- **Nothing about price inside the app at first** (ADR 0106 D-5).

### D-8 — Legal pages, counsel and paperwork

1. **Counsel reviews the privacy policy and the legal duties before the paid plan takes any
   money** (answer 12). The questions put to counsel: the DSA (whether it applies, Art. 13's
   representative, and *"normally provided for remuneration"* once a fee is charged), the Online
   Safety Act (age assurance), GDPR for a US-region box (the Art. 9 consent wording, Art. 27,
   processor transfers), and consumer law for the paid plan, folded into #1750's request, which
   already asks about DSA trader status for the App Store. **The free invite-only beta may launch
   on the project's own policy** (D-5) before counsel has answered; no checkout opens (ADR 0106
   D-5) until counsel has.
2. **Before registration opens to the public** (D-4.2), the hosted instance has: a privacy policy
   section for it (D-5), terms of service, the notice page and statement-of-reasons flow that
   already exist, the UK Online Safety Act illegal-content and children's-access assessments
   ([`docs/moderation/`](../moderation/illegal-content-risk-assessment.md) holds drafts), the DSA
   points of spike 0019 answered by counsel, and the moderation answer of D-4.6.

### D-9 — How this relates to earlier ADRs

| ADR | What happens |
|---|---|
| [0002](0002-local-first-architecture.md) A, D | Applied: the project runs a public instance, which A left open, and D's *"leaving costs a re-sync"* is D-1.4. No amendment |
| [0036](0036-a-self-hostable-instance-server-now.md) D-1.4, D-3, D-7 | D-1.4 and D-3 kept; D-7's owner's call made (D-1.5). A dated pointer entry |
| [0046](0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) | Its 2026-10-09 entry and 2026-11-14 point 5 superseded on the hosted instance only (D-6); Q10 consent kept. A dated pointer entry |
| [0048](0048-workouts-that-change-during-the-ride.md) D-11 | The operator's key is never used for a rider's re-plan or post-ride analysis: superseded on the hosted instance only, for re-plans and post-ride analyses on the project's key within D-6.4's quota and ceiling; the rider-consent and masking rules kept. A dated pointer entry |
| [0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-6, D-8, D-10, D-11 | D-8's no-link rule superseded on the hosted instance on D-2.3's conditions; D-6 extended by the card in the app (D-2.5); D-10 applied (D-5); D-11 unchanged, the native apps alone syncing at first (D-1.6). A dated pointer entry |
| [0057](0057-store-fees-the-publisher-pays-are-outside-adr-0036-d-7.md) D-2, D-3 | Applied as written; ADR 0106 says why a fee for the hosted service is within them |
| [0040](0040-a-history-index-on-the-riders-instance.md) D-5, D-6 | Unchanged; whether the hosted box runs the embedding model on a CPU is Q4(b) |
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
- **Money, small but real**: **about $6 to $9 a month at 100 riders and $17 to $23 at 1,000**,
  with every ride written up, the sum of the cost table in Context (box, backups, mail and hosted
  AI), and a monthly bill the project, not a rider, owes. ADR 0106 D-3 sizes the payers from these
  same figures. Both sit under the $50 ceiling of D-6.4.
- **One box is one point of failure.** An outage costs hosted riders reachability, never history
  (ADR 0036 D-3 (b)).
- **A reversal the owner made on 2026-10-09 is undone for one instance.** Two rule sets for
  hosted AI now exist, and a reviewer must know which instance a change is for (D-0, D-6.7).
- **A popular hosted instance is the load-bearing reference instance ADR 0002 A warns of.** D-1.4
  is the guard, and Q9 asks whether more is needed.
- **Email becomes a way into an account** (D-2.6).
- **Usernames can be enumerated at sign-up** (D-2.2): accepted for the invite-only beta, and
  covered by #3514's abuse controls before `open`.
- **An old app build is cut off after a compromised rotation** until its rider updates (D-2.5).

### Constraints this places on other work

| Work | Constraint |
|---|---|
| The VPS deploy variant | TLS on the box (D-2.3), a performed restore, off-box backups |
| The mailer | Behind `RecoveryMailer`; every mail carries the typed code; a link only on D-2.3's conditions |
| Username and email sign-in | D-2.2 and D-2.3; ADR 0047 D-8's rules on every mailed token; tokens in the fragment; a test that a GET of any link changes nothing |
| The web account page's sign-in | D-2.3: a billing-only token redeemed only by a POST; `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, no third-party resource; a test that the token cannot add a device key or reach a rider-data route |
| Passkeys | D-2.4; reuse ADR 0069's WebAuthn module |
| The hosted card in the app | D-2.5; a test that the app pins from the compiled card and refuses a mismatch; a minimum-version refusal after a compromised rotation, tested |
| Sync | D-1.6: the native apps only; a website-loaded build offers no sync (ADR 0047 D-11) |
| Project-paid model | D-6.1 to D-6.3, D-6.6, D-6.7; consent naming the service |
| Quotas and ceiling | D-3.3, D-3.4, D-6.4, D-6.5; $50 a month in total, 30 write-ups per paying rider, 2 GB per rider; admission reserves the 40,000-token worst case and settles afterwards, with a test that concurrent jobs near the ceiling cannot together pass it; the alarm proven by a breach |
| Abuse controls | D-4.3 before `open`, the username-availability check included (D-2.2) |
| Moderation | D-4.6: the project's owner for the beta; revisited before `open` |
| Legal pages | D-4.5, D-5 (the two policy sentences of D-5.1), D-8; counsel before the first charge |
| `docs/cost-model.md` | Gains the hosted lines and ADR 0106's revenue side, with `check:cost-model` green |

---

## What the owner has not decided

Each has the author's recommendation, which **the owner has not given**. The owner answered Q4(a),
Q5's ceiling, write-up quota and storage, Q6 and Q7 on 2026-11-29; they are decisions now (D-1.6,
D-3.3, D-6.4, D-4.6, D-8.1) and are taken off this list. The numbers of the rest are kept, so that
references to them still hold.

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
4. **Q4(b) — The history index on a CPU.** Whether the history index's embedding model runs on
   the box's CPU. *Recommended*: measure it on the beta box; off until measured. (Q4(a), a
   website-loaded build syncing, is answered: D-1.6.)
5. **Q5 — The rest of the numbers.** The ride count per month, the room limits, the re-plan quota,
   and whether a paying rider's storage is higher than D-3.3's 2 GB, and by how much.
   *Recommended*: set them from the beta's first month of use, below the $50 ceiling.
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
pin and the minimum-version refusal, the quota and ceiling refusals before a key is read, the
worst-case reservation under concurrent jobs, the alarm breach, the link page that never redeems a
token on a GET, and the billing token that reaches nothing but billing.

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-11-29** — **The owner answered Q10 and Q2 on 2026-11-29, both as recommended**, given in
  conversation and recorded here in the author's words. The Status line's *"not built until Q10
  and Q2 are answered: until Q10 is, a mail carries the typed code alone"*, the Supersedes list's
  *"once Q10 accepts the link"* and *"once Q2 accepts it"*, and the two entries in *What the owner
  has not decided* no longer hold:
  - **Q10 (mail links, D-2.3): accepted.** On the hosted instance a sign-in or recovery mail may
    carry an `https:` link, verified for the app as an Android App Link and an iOS Universal Link,
    on every one of D-2.3's conditions unchanged: TLS ends on the project's own box, and links stop
    if it is ever put behind an edge that terminates TLS; the link is on the hosted instance's own
    origin and a custom URL scheme stays refused; a browser never redeems a recovery or
    confirmation token, the one exception being the separate single-use, billing-only token of the
    web account page, which only a POST redeems and never the GET that opens the link; the token
    travels in the fragment; and **every mail still carries the typed code**. ADR 0047 D-8's
    *"no link of any kind"* is therefore superseded for the hosted instance only, as the
    Supersedes list says, and stands everywhere else.
  - **Q2 (the hosted instance's card compiled into the signed app, D-2.5): accepted**, on D-2.5's
    terms, including the minimum-version refusal: after a compromised rotation of the hosted
    instance's identity key, the instance refuses every sealed request from a build below the first
    build carrying the new card. ADR 0047 D-6's three sources are therefore extended by the signed
    app build, for the hosted instance only.
  - **D-2.3 and D-2.5 now take effect without a hold**, and their build issues may build them:
    [#3509](https://github.com/openzigs/onyourleft/issues/3509) (username and email sign-in, with
    the link) and [#3510](https://github.com/openzigs/onyourleft/issues/3510) (the hosted card in
    the app; its named choice still waits on Q8). The tests *Constraints* names for both stand.
  - **Still open**: Q1 (model provider and EU routing), Q3 (Share mode for self-hosters), Q4(b)
    (the history index on a CPU), the rest of Q5 (ride and room limits, the re-plan quota, and a
    paying rider's storage), Q8 (the named choice in the app) and Q9 (keeping ADR 0002 A true).
- **2026-12-04** — **The owner ruled on the hosted beta on 2026-12-04**, after a second hosting
  research pass, in a comment on the epic
  [#3504](https://github.com/openzigs/onyourleft/issues/3504) (the research itself is kept off the
  repository; its findings are restated on each sub-issue). Recorded here in the author's words.
  **Two of these rulings narrow decisions of this ADR, D-6.4 and D-8.1, and do not merely correct a
  fact.** They are entered as an amendment at the owner's direction; ADR 0013 D-3 sends a changed
  decision to a superseding ADR, and if the owner prefers that form, a superseding ADR replaces
  this entry's points 1 and 2 and nothing else moves.
  1. **The ceiling is $20 a month, all in, for the beta.** D-6.4's *"monthly spend ceiling of $50
     in total, hosting plus model"* is narrowed to **$20** while the hosted instance is in its
     beta; everything else in D-6.4 holds (the hosting bill as a setting, the remainder as AI's
     budget, the refusal before a key is read, the worst-case reservation, the prepaid balance as
     a second, hard cap). The expected bill is about $8 to $10. Q5's *"below the $50 ceiling"*
     now reads *below the $20 ceiling*. Raising it is a new owner ruling. D-6.5's alarm fires at
     **50%, 80% and 100%** of the $20, from off the box (point 6), and **prepaid provider credit
     is the hard cap**.
  2. **No counsel; the paid tier stays closed until the owner accepts the risk.** The owner said
     on 2026-12-04 that the project will not have counsel for the hosted beta (#1750 is closed).
     D-8.1's *"Counsel reviews the privacy policy and the legal duties before the paid plan takes
     any money"* and *"no checkout opens … until counsel has"* are replaced: **no checkout opens
     until the owner explicitly accepts the risk of taking money without counsel, in a recorded
     decision** (an amendment entry here or a superseding ADR, not an issue edit). In exchange,
     **the beta is narrowed**: it launches **invite-only** (D-4.2's `invite` or `approval`, never
     `open`), **US-only** (invitations go to riders in the United States, and the terms say the
     service is not offered in the EU or the UK), **adults only (18+)**, as D-4.4 already says,
     and **with no public user content**. Its legal pages are the project's own, adapted from
     open-licensed policy templates. D-4.5's GDPR paragraph and D-8.1's questions about the DSA,
     the Online Safety Act and Art. 27 are not answered by this: they are kept out of scope by not
     offering the service in the EU or the UK, and **they come back before registration opens**
     (D-8.2) or before any rider outside the US is invited. Everywhere D-8 and the *Constraints*
     table say *counsel*, read *the owner's recorded risk acceptance*. **This narrows D-4 and
     D-8.1**: less is offered, to fewer people, and one gate changes owner.
  3. **Washington's My Health My Data Act: comply.** The hosted instance asks for a **separate
     opt-in consent for consumer health data** (D-4.5's explicit health-data consent is that
     consent, and its wording names the Act's terms), publishes a **Consumer Health Data privacy
     page** apart from the privacy policy, offers a **rights and deletion request path**, and
     **never sells consumer health data**. A breach is handled under a written runbook that meets
     the FTC Health Breach Notification Rule's notice to riders and the FTC within 60 days.
  4. **The box (Q1's host half, and the cost table).** **OVHcloud US VPS-1 in US East** (2 vCPU,
     4 GB, 40 GB NVMe, unmetered traffic, DDoS protection and a daily provider backup included),
     at **$5.35 a month with no commitment** ($4.54 is its 12-month rate). **DigitalOcean's 2 GB
     droplet** is the fallback. **Hetzner US is out.** The cost table in Context is corrected
     here, not in the body: its first row's *"Hetzner CAX11 / CAX21"* is wrong for a US box,
     because the CAX line is sold in the EU only, and Hetzner's US prices rose on 2026-06-15, so
     its smallest US server (CPX11) is about $21.09 a month with IPv4 (secondary price trackers
     read 2026-12-04; Hetzner's own page renders its prices client-side). The row's *"about $5 to
     $8 a month"* still holds for 100 riders on the OVH box. The mail row's *"Amazon SES $0.10
     per 1,000"* no longer holds for a new account: SES has had no free tier for new accounts
     since 2026-07-21 and its Essentials plan is $0.16 per 1,000. D-4.1's *"the host is the
     owner's to pick (Q1) and is not named here"* is answered for the host; **Q1's model provider
     and EU routing stay open** (EU routing is moot while the beta is US-only).
  5. **The hostname is `ride.openzigs.com`.** Its DNS is on Cloudflare in **DNS-only mode, never
     proxied**, because a proxied record ends TLS at an edge and D-2.3 then stops every mail link.
     The zone carries **DNSSEC** and a **CAA** record naming the certificate authority the box
     uses, and the domain is under **registrar lock**. The hostname is chosen once: the compiled
     card (D-2.5) and the App Links pin it.
  6. **TLS, mail, hardening, backups and alerting.** **Caddy terminates TLS on the box**, which
     is D-2.3's *"TLS ends on the project's own box"*, with no CDN or proxy in front. **Mail is
     Resend's free tier with click and open tracking off** (tracking would rewrite a link through
     the mail provider's domain); Amazon SES is the fallback. **SSH is reached over Tailscale
     only, with keys only**; the box runs unattended upgrades and a default-deny firewall, and
     every container port is bound to localhost. **Backups**: restic, encrypted, to Backblaze B2
     (S3-compatible storage, as D-4.1 says), with **a restore performed every month**; the OVH
     daily backup is a second, provider-side copy. **Alerting is all off the box**: Grafana Cloud
     Free (alert rules on the instance's own metrics), healthchecks.io (a dead-man switch for the
     backups and the spend job), Better Stack Free (uptime and certificate expiry), delivered by
     ntfy and by email to the owner.
  7. **What the beta does not run, and why.** **No error tracker that captures request data** and
     **no IP-logging ban tool (fail2ban, CrowdSec)**, because the privacy policy promises that the
     project's instance holds a rider's internet address **in memory only, for at most an hour,
     and never writes it to a log or its database**, and that the app has no crash reporting. A
     tool that reads or keeps addresses from logs would make that promise false, so adding one
     needs a privacy-policy change first. Caddy's access log stays off for the same reason.
  8. **Real-time AI: a monthly allowance of AI-pacer and AI-bot minutes per rider** (a second
     owner ruling of 2026-12-04, in its own
     [comment on #3504](https://github.com/openzigs/onyourleft/issues/3504#issuecomment-7414230671)).
     The AI pacer and the AI-bot race call the model throughout a ride, not once after it: the
     pacer decides every 5 s (`MODEL_PACER_DECIDE_EVERY_S`, about 720 calls a riding hour), and
     the bots ask every second with one call out at a time (`MODEL_TACTICS_ASK_EVERY_MS`, about
     900 calls an hour at a round trip of about 4 s). **Estimated at $0.10 to $0.20 per riding
     hour on a cheap model, not measured.** On the hosted beta each rider gets a small monthly
     allowance of these minutes, **starting at 30 minutes a month** and set from #3516's
     measurement before the beta opens (at the estimate, 100 riders using all of it is about $5
     to $10, inside the $20 with the box and the write-ups). It runs **under the same per-rider
     quota and the same spend ceiling as write-ups** (D-6.4; the alarm of point 1 counts this
     spend). When a rider's allowance is used, or the ceiling is reached, **the ride carries on
     with the built-in rules** (the device-rule pacer, seeded bot tactics) and says so plainly; a
     ride never stops for it. D-6.3's *"Who may use it"* is widened by these minutes on the hosted
     instance only. **Self-hosted instances are unaffected.** This adds a line to the cost table
     in Context, which prices write-ups only: real-time AI, $0.10 to $0.20 per riding hour,
     estimated.
  9. **AI bike fit: 2 fit checks per rider a month, with consent at every check** (a third owner
     ruling of 2026-12-04, in its own
     [comment on #3504](https://github.com/openzigs/onyourleft/issues/3504#issuecomment-7414360715)).
     The fit check's hosted picture path (ADR 0050, ADR 0095; proven against a vision model in
     #3039) sends side-camera pictures to a vision model, **estimated at $0.001 to $0.003 a
     picture, or 1 to 3 cents a fit check, not measured**. On the hosted beta each rider gets **2
     fit checks a month** to start, under the same per-rider quota and the same $20 ceiling as
     write-ups and point 8's minutes. **Explicit consent each time pictures are sent**, never a
     standing setting; the provider is called with **zero data retention**; the pictures are
     **never stored** on the instance, and the app shows exactly what was sent (#1741); pose and
     measurements stay on the device, and only the pictures the rider chooses leave it. **Pictures
     of the rider's body are consumer health data** under point 3's Washington My Health My Data
     Act compliance. This adds a second line to the cost table in Context: AI bike fit, 1 to 3
     cents a check, estimated.
  - **What follows for the build issues**: #3507 (the VPS variant) builds points 4 to 7; #3508
    point 6's mail; #3513 points 1, 8 and 9 (the minutes and fit-check quotas, the fallback and
    its notice, and this spend in the alarms); #3512 names the pacer, the bots and the fit
    check in the hosted model's consent, with point 9's consent at every check; #3516 measures
    prompt and response sizes and the cost per riding hour of the pacer and bots, and the cost
    per fit check; #3515 points 2, 3 and 9's policy text; #3518 waits on point 2's risk
    acceptance instead of counsel; #3519 re-prices `docs/cost-model.md` from point 4 and adds
    the lines of points 8 and 9. **The free write-ups, point 8's minutes and point 9's fit checks
    are all hosted AI a beta rider gets before phase 3**: the paid entitlement
    (ADR 0106 D-4) does not exist while checkout is closed, so D-6.3's *"a rider whose account
    carries the paid entitlement"* names nobody until then.
  - **Still open**: Q1's model provider, Q3, Q4(b), the rest of Q5, Q8 and Q9.
- **2026-12-08** — **Points 8 and 9 of the 2026-12-04 amendment are narrowed, for the beta, to
  write-ups only on the project's key.** The owner ruled on 2026-12-08, on the security review of
  [#3977](https://github.com/openzigs/onyourleft/pull/3977) (which resolves #3515), that the hosted
  pages list only what #3976 and #3979 build. Recorded here in the author's words. During the beta
  the project's key pays for **a new account's free write-ups, given once**, and nothing else: no
  allowance of AI-pacer or AI-bot minutes (point 8) and no fit checks (point 9) run on it. A picture
  of the rider is looked at only by a hosted service the rider holds their own key for, under the
  rider's standing switch on the Camera page; the project's key is never used for a picture, and
  the hosted instance runs no picture model of its own. Point 9's *"explicit consent each time …
  never a standing setting"* therefore describes no path the beta has. The privacy policy, the
  Consumer Health Data page and the hosted terms say this. Putting minutes or fit checks on the
  project's key later is a new owner ruling, with the pages and the consent changed first.
- **2026-12-08** — **The owner decided Q1's model host on 2026-12-08: OpenRouter**, in a comment on
  the epic [#3504](https://github.com/openzigs/onyourleft/issues/3504), as the research on that
  epic recommended and as [#3039](https://github.com/openzigs/onyourleft/issues/3039) used it.
  Recorded here in the author's words. This answers Q1's *model provider* half for the hosted
  instance; it changes no earlier decision of this ADR, and no earlier entry is edited.
  1. **Conditions the host is accepted on.** **Zero data retention and `data_collection: "deny"`
     are enforced for the whole account**, not per request. The route is **a US one**.
     **Prepaid credit of $5 to $10 is the hard cap**, under the beta's $20 a month ceiling (entry
     of 2026-12-04, point 1), as that entry's *"prepaid provider credit is the hard cap"* says.
  2. **The model is not decided.** Which open-weight model the hosted instance runs stays open
     until [#3516](https://github.com/openzigs/onyourleft/issues/3516) measures two or three on
     the box, and is then a separate answer.
  3. **EU routing stays moot** while the beta is US-only (entry of 2026-12-04, point 2). Q1's
     question of an EU route comes back with the EU, as that entry says.
  4. **No vendor is named in source**, by the owner's ruling, which keeps ADR 0031 D-4's rule
     that the client names no vendor. The privacy pages and the consent name the service
     ([#3515](https://github.com/openzigs/onyourleft/issues/3515)); this entry does not edit them,
     and the name is entered there when those pages go live. The model-service row of
     [`docs/hosted/processing-agreements.md`](../hosted/processing-agreements.md), which read
     *"the provider is not chosen yet (ADR 0105 Q1)"*, is changed with this entry to say the
     service is the hosted instance's operator setting, chosen under this entry, and named on the
     privacy pages at go-live; it names no vendor.
  - **Still open**: Q1's open-weight model (to be picked after #3516) and its EU routing, Q4(b),
    and the rest of Q5. Q3, Q8 and Q9 were answered earlier the same day, in the owner's comment
    on #3504, and are recorded with #3510's work.
- **2026-12-09** — **The AI pacer and the AI bots are put back on the project's key, for the beta,
  by the owner's ruling of 2026-12-08** in the maintainer session that filed
  [#4004](https://github.com/openzigs/onyourleft/issues/4004) (*"offer the AI bots and the AI pacer
  on the hosted beta, on the project's key through OpenRouter, metered against the $20 ceiling"*).
  Recorded here in the author's words; **the decision itself is
  [ADR 0110](0110-the-ai-pacer-and-ai-bots-on-the-hosted-instances-key.md), accepted by the owner on
  2026-12-09**, which supersedes
  ADR 0071 D-5.1 and ADR 0072 D-8.1 in part (both say their decisions are reversed only by a superseding
  ADR), and this entry only points there. It is the *"new owner ruling, with the pages and the consent
  changed first"* that the first entry of 2026-12-08 asks for, for point 8 of the entry of 2026-12-04
  and not for point 9: fit checks stay off the project's key.
  1. **What is built** (#4004). On the hosted instance in Share mode, with
     `OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH` set, a rider the instance's own model is not offered to
     may have the AI pacer and the AI bots on the project's key, through the same admission and
     reservation (`allowance.ts`, kind `ride-ai`), the same whose-key decision (`hosted-key.ts`
     §`jobKeyHolder`) and the same consent and masking (`source.ts` §`modelForSource`) as a
     write-up. Each call is admitted before any key is read and counted in the rider's monthly
     minutes, a minute with any call counted once; a call is never run unmetered. When the minutes
     or the ceiling are used, the ride carries on with the device's own pacer and seeded bots and
     says so (point 8's fallback). **Self-hosted instances are unchanged** (D-6.7: Share mode is
     refused there at start).
  2. **What it widens.** ADR 0071 D-5.1 (*"No hosted model plays the bots, on any key"*) and ADR 0072
     D-8.1's same rule for the pacer, on the hosted instance only, and on the project's key only: a
     key a rider stores takes its place for write-ups, and the pacer and bots are then not offered on
     the service. The ride's own consent (ADR 0071 D-5.2) still gates every call, naming the
     service's origin where it named the local model's address. The slot and the warm-up (D-6) do
     not apply on the service: there is no model on the box to share or to load.
  3. **The consent and the pages.** The consent to the shared key gains a version of 2026-12-09
     naming the pacer and the bots and what each sends; the privacy policy, the Consumer Health Data
     page, the hosted terms and the processing record say the same. No rider had agreed to the
     version of 2026-12-08 (no invite was sent), so none is asked again; a later change of these
     words needs #3982's re-consent first.
  4. **The figure is not set.** The minutes default to zero, so nothing runs on the project's key,
     until #4004's measurement (with #3516) of the cost per riding hour, the round trip against the
     bots' one-call-at-a-time cadence and the decision quality on the shortlisted models; the owner
     then sets the figure. Point 8's *"starting at 30 minutes a month"* is the proposal it is
     measured against.
- **2026-12-16** — **D-5.3's *"privacy-zone trims before upload (ADR 0004)"* is not what the code
  does**, found by the privacy audit of 2026-12-11
  ([#4283](https://github.com/openzigs/onyourleft/issues/4283)). A sync sends the ride's true file,
  sealed for the instance alone, and trims nothing; the privacy policy says so, and ADR 0004's entry
  of the same date records it for decision C. The zones are applied on the device to what the
  instance lets reach another rider — a published segment's path and a shared effort — and, since
  #4283, a zone added later takes those off on the next sync. Nothing about the hosted instance
  changes: D-5.3's other two rules stand.
- **2026-12-30** — **D-9's row on ADR 0028 D-6.4 is superseded in part by [ADR 0128](0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md)**
  ([#5111](https://github.com/openzigs/onyourleft/issues/5111)), **Accepted** by the maintainer on that date: the hosted instance may offer group rides and
  races its operator plans, once its terms and privacy text say so, and private ones riders plan by code.
  **Public rooms that riders make stay off there.** What a membership covers is not decided by it. **Nothing of it is built yet, so what the app and an instance do today is unchanged.** This entry only
  points there; nothing else in this ADR changes.
- **2026-12-30** — **[ADR 0129](0129-a-membership-for-riding-together-on-the-hosted-server.md)
  supersedes D-3.1, D-3.2, D-3.3, D-6.3 and D-6.4 in part, from the day the beta ends** ([#5116](https://github.com/openzigs/onyourleft/issues/5116)).
  Until then nothing here changes, and rooms on the hosted instance are free. After it, riding with others there
  needs a paid membership or a member's invitation, and the monthly AI allowance belongs to a higher tier. It
  also answers the part of Q5 on a paying rider's storage: the same 2 GB as everybody. A self-hosted instance is
  not touched. No checkout is open, and this entry opens none.
- **2026-12-30** — **[ADR 0130](0130-administering-riders-from-a-computer.md) supersedes D-5.2 in part**
  ([#5121](https://github.com/openzigs/onyourleft/issues/5121)), **Accepted** by the maintainer on that date, but for its published words. The reasons for reading a
  rider's data stand. The actions that are logged are to include the owner looking a rider up, and the operator
  log is to be kept 3 years. Point 7 of the 2026-12-04 entry stays true. **Nothing of it is built, and nothing
  of it is switched on for the hosted instance before the maintainer has approved the words and they are
  published**, so what that instance does today is unchanged. This entry only points there; nothing else in this
  ADR changes.
