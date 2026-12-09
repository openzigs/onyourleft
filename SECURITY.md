# Security Policy

## Reporting a vulnerability

**Please do not open a public issue for a security vulnerability.**

Use GitHub's [private vulnerability reporting](https://github.com/openzigs/onyourleft/security/advisories/new)
— it is enabled on this repository. That creates a private advisory visible only to maintainers,
where a fix can be prepared and a CVE requested before anything is disclosed.

**Private vulnerability reporting is the only channel for a report**, for the code and for the hosted
service alike. We take no report by email, issue, discussion or chat, and the hosted service's
`/.well-known/security.txt` points to the same form. If you cannot use it, open a regular issue saying
only that you have a security report and asking how to reach us through it. **Do not include details
in that issue.**

### What to expect

This is a volunteer open-source project with no paid staff and no SLA. Realistically:

- We will acknowledge a report when we see it, not within a guaranteed window.
- We will tell you whether we think it is a real issue and roughly when we expect a fix.
- We will credit you in the advisory unless you ask us not to.

If a report is urgent and we are not responding, say so in a public issue **without details** —
that is a legitimate way to get attention and it does not disclose the problem.

## The hosted service

The project runs **one hosted instance** of `apps/instance` for riders who do not run their own
([ADR 0105](docs/adr/0105-a-project-run-hosted-instance-as-an-optional-service.md)). It is a running
service on the public internet, not a plan, and it is in scope:

- **What is in scope there**: the instance's HTTP API and room sockets, the TLS edge in front of it
  (Caddy on the same box), and how it is deployed: the host-neutral templates under
  `apps/instance/deploy/vps/`, the signed-tag deploy, the backups and the alerting
  ([`docs/self-hosting/vps.md`](docs/self-hosting/vps.md)). Everything under "What is in scope" below
  applies to it too, and a way for one rider to reach another's data on it is high severity.
- **What is not**: the third-party services it uses (the server, DNS, storage, mail and monitoring
  providers), which you should report to them; and load testing or a denial of service against it.
  Do not test against the hosted instance with other people's accounts or data: run your own from
  this repository, which is the same code.
- **How to report**: through private vulnerability reporting, above, and only there. Its
  `/.well-known/security.txt` (RFC 9116) says the same.
- **No error tracker captures request data.** The service runs no error tracker that stores request
  bodies, headers or addresses, no fail2ban and no CrowdSec, and it writes no IP address to any log
  ([`docs/operating-an-instance.md`](docs/operating-an-instance.md#behind-caddy-on-a-vps-the-clients-address-and-the-logs)).
  So a report cannot be matched to what we logged: tell us what you sent and what came back.

## Supported versions

Releases are tagged `vX.Y.Z` in this repository, the first being `v0.9.0`. **The latest release and
`main` are supported**: a fix lands on `main` and ships in the next release, and no earlier release
gets a backport. The hosted instance is deployed only from signed tags of this repository, so a fix
reaches it with the next tag deployed there.

## What is in scope

This project handles data that is genuinely sensitive, so the following are all real reports:

- **Location data from activity files.** GPS traces reveal where people live and ride. Anything that
  exposes a private activity, defeats a privacy zone, or leaks location through an API response,
  an export, a cache or an error message is in scope. See
  [ADR 0004](docs/adr/0004-privacy-and-location.md) and issue
  [#21](https://github.com/openzigs/onyourleft/issues/21).
- **Health data.** Heart rate and power are health data under both Google Play and App Store policy.
- **Cross-athlete data exposure.** Any path where one athlete can read another's activity, stream or
  personal data — including a query that matches on an entity id without also filtering on the
  owning athlete.
- **Bluetooth handling.** Malformed or hostile GATT payloads from a device that is not what it
  claims to be. Sensor data is untrusted input.
- **Activity file parsing.** FIT, GPX and TCX are parsed from files users supply. Malformed input
  should produce an error, never memory corruption, a crash loop, resource exhaustion or code
  execution. XML external entity handling in GPX and TCX is specifically in scope.
- **Trainer control.** A smart trainer applies physical resistance to a person who is pedalling.
  Anything that lets an attacker set resistance or an ERG target is a safety issue, not only a
  security one, and will be treated as high severity.
- **Self-hosted instances.** Authentication, authorisation, and instance-to-instance federation.

## What is out of scope

- Reports from automated scanners with no demonstrated impact on this codebase.
- Vulnerabilities in third-party dependencies with no exploitable path here — report those upstream,
  though we do want to know if we are exposing one.
- Social engineering, physical attacks, or anything requiring a compromised device the user already
  controls.
- Missing hardening headers with no demonstrated exploit.

## Our own security tooling

This repository has, all free for public repositories:

- **CodeQL code scanning** (default setup) — static analysis on push and pull request.
- **Secret scanning with push protection** — a commit containing a recognised credential is blocked
  at push time.
- **Dependabot alerts and security updates** — automatic pull requests for vulnerable dependencies.
- **Private vulnerability reporting** — the form linked above.

Dependency licences are also gated per package: see
[`CONTRIBUTING.md`](CONTRIBUTING.md) and [ADR 0001](docs/adr/0001-licence.md). That is a licence
control rather than a security one, but it is enforced in the same place.

## A note on scope, honestly

This policy was written before the first line of code, so that it would be in place when the code
landed. The code has landed and the hosted service above is running: the scope list is the system as
it is now, and it is deliberately specific so that a reader can tell what we consider a real report
rather than guessing.
