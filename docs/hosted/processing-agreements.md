# Processing agreements — the project's hosted instance

**The record that each company processing riders' data for the hosted instance is under a data
processing agreement**, as ADR 0105 D-4.5 asks ([#3515](https://github.com/openzigs/onyourleft/issues/3515)).
It records **the fact and the date** an agreement was accepted, and nothing else: never the
agreement's text, an account, a key ID, a bucket name or anything else from the real deployment
([the hosted deploy rules, section 2](../agents/instance.md#2-what-never-goes-in-the-repository-an-issue-a-pr-a-commit-message-or-a-comment)).

**Only the owner fills in a date**, the day they accept that provider's agreement in its console,
by a pull request that changes that row and nothing else. A row with no date is an agreement not
yet recorded; the go/no-go list before the first invite
([`vps-runbooks.md` section 4](../self-hosting/vps-runbooks.md#4-gono-go-before-the-first-invite))
has a line that every row that receives rider data is dated.

The [privacy policy](../privacy-policy.md#the-projects-hosted-instance) says what each one receives;
this table repeats only enough to say why it needs an agreement.

| Provider | Role | Receives riders' data | Agreement accepted |
| --- | --- | --- | --- |
| OVHcloud (US) | the server, and its provider-side automatic backup | yes: everything the hosted instance holds | not yet recorded |
| Backblaze (B2) | off-server backups | yes, encrypted before it leaves the server | not yet recorded |
| Resend | mail | yes: a rider's email address, and the codes, links and account notices mailed to it, kept 30 days | not yet recorded |
| The AI model service | write-ups, and the AI pacer and AI bots during a ride ([#4004](https://github.com/openzigs/onyourleft/issues/4004)), on the project's key, and nothing else | yes, what a write-up, or a ride with the AI pacer or AI bots, a rider asked for and agreed to sends — for the pacer and bots their power per kilogram, cadence and heart rate, and their place in a race — masked, with zero data retention | not yet recorded: the service is the hosted instance's operator setting, chosen under ADR 0105 (amendment of 2026-12-08), and named on the privacy pages at go-live |
| Paddle | merchant of record for the paid plan | yes, once checkout opens: a payer's email, payment details and country, never ride data | not needed until the owner's recorded risk acceptance opens checkout (ADR 0106, amendment of 2026-12-04) |
| Grafana Cloud, healthchecks.io, Better Stack | monitoring from off the server | **no**: the server's own metrics, pings and uptime checks only | not needed while they receive no rider data |
| ntfy | pushes the server's alerts, and a notice of each sign-in to the server, to the owner | **no**: fixed sentences about the server | not needed while it receives no rider data |
| Cloudflare | DNS for the hosted instance's name, **DNS only**, never proxied | **no**: it answers lookups of the name and never sees a request to the instance | not needed while it is DNS only |

The VPN the owner reaches the server through, and the certificate authority that issues its TLS
certificate, receive no rider data either, and need no agreement.

**A new processor** is added here, and to the privacy policy and the
[Consumer Health Data page](consumer-health-data.md), **before** it receives any rider's data. A
monitoring service that begins to receive rider data stops being "not needed" on the same day.
