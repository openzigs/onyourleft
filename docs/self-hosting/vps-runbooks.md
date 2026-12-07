# Runbooks for an instance on a VPS

The runbooks for the box [`vps.md`](vps.md) sets up
([#3733](https://github.com/openzigs/onyourleft/issues/3733), epic
[#3507](https://github.com/openzigs/onyourleft/issues/3507)): every secret and how to rotate it, what to
do when the box may be compromised, every place the box sends traffic, and the go/no-go list before the
first rider is invited. Like the guide, it is written for any self-hoster and names no provider account,
host, address or contact: wherever a value is yours, it says what kind of value it is.

**The setup log stays in your own private notes.** What you did on the box, with which account and from
where, is a record of the real deployment. Keep it in your password manager or private notes, never in
the repository, an issue or a pull request, and none of it is in these documents (the hosted deploy
rules in [`docs/agents/instance.md`](../agents/instance.md#hosted-deploy-rules-3727-epic-3504)).

## 1. Secrets rotation

Every secret the deploy reads, where it lives, how to rotate it, and what stops working until the
rotation is finished. The first column names each file as it sits beside `compose.yaml` (or under
`/etc/onyourleft/`): `apps/instance/deploy/vps/runbooks.test.sh` derives the secret files the VPS compose
files, the Alloy config and the scripts read, and fails if one of them is missing from this table.

**Each secret is also in your password manager**, so that a lost box loses no credential. Write each new
value there before you put it on the box, and rotate by typing or pasting it (`sudo tee <file> > /dev/null`,
then Ctrl-D), so it is in no shell history. A file keeps its owner and mode when `tee` writes it; check
with `check.sh --inside` afterwards.

### 1.1 Files on the box

| File | What it is | How to rotate | What stops meanwhile |
| --- | --- | --- | --- |
| `secrets/instance-secret-key` | `OYL_INSTANCE_SECRET_KEY`: wraps the instance's own keys and riders' hosted model keys ([Operating](../operating-an-instance.md#the-instances-secrets)) | stop the instance; remove the file, and the next start makes a new one; run `instance-key reset` ([The instance's keys](../operating-an-instance.md#the-instances-keys)); download the new emergency kit | every device must pin again from the new instance card; sealed routes answer `unavailable` until the reset; every rider's hosted model key must be set again; snapshots taken before need the old secret for their keys |
| `secrets/metrics-token` | `OYL_INSTANCE_METRICS_TOKEN`, which `/metrics` asks for | stop the instance, remove the file, and start it: it makes a new one. Then run `alerting.sh` again so Alloy's copy matches | Alloy's scrape of `/metrics` is refused until `alerting.sh` copies it, so the instance's alert rules fire on no data |
| `secrets/smtp-password` | the mail relay's SMTP password, with email recovery on ([Email recovery](../operating-an-instance.md#email-recovery)) | make a new sending-only credential at the mail provider, write it here, restart the instance, then revoke the old one | no recovery or sign-in mail is sent between the revoke and the restart |
| `secrets/setup-code` | the first-run setup code, while the setup is open | the instance makes a new one at every start while the setup is open; `operator setup-code` makes one now | nothing: the old code stops working |
| `secrets-alloy/remote-write-token` | the Grafana Cloud access policy token Alloy writes metrics with (`metrics:write` only) | make a new token with the same single scope, write it here, deploy the running tag again (it recreates Alloy), then delete the old token in Grafana Cloud | no metrics leave the box: every alert rule fires on no data |
| `secrets-alloy/metrics-token` | Alloy's copy of `secrets/metrics-token` | `alerting.sh` writes it from the instance's; never edit it by hand | as `secrets/metrics-token` |
| `secrets-restic/repository` | the restic repository's address on the bucket | only when the bucket changes: write the new address, `restic.sh init`, and keep the old bucket until a drill passes on the new one | backups go nowhere until `init` |
| `secrets-restic/restic-password` | the restic repository's password | `restic key add` with the new password, write it here, run a backup and a drill, then `restic key remove` the old key (from a clone with both, off the box) | nothing, if the new key is added before the old is removed; a drill must pass before the old key is removed |
| `secrets-restic/b2-credentials` | the box's B2 application key (no `deleteFiles`) | make a new key with the same four capabilities on the same bucket ([vps.md 8.1](vps.md#81-once-the-bucket-and-its-key)), write it here, run `restic.sh backup`, then delete the old key | backups fail between the delete and the write; `check.sh --inside` says so |
| `secrets-restic/ping-backup` | the healthchecks.io ping URL of the 6-hourly backup | make a new check, write its URL here, delete the old check | the old check alerts as missed until it is deleted |
| `secrets-restic/ping-forget` | the ping URL of the forget and prune | as `ping-backup` | as `ping-backup` |
| `secrets-restic/ping-check` | the ping URL of the weekly `restic check` | as `ping-backup` | as `ping-backup` |
| `secrets-restic/ping-drill` | the ping URL of the monthly restore drill, on the drill machine only | as `ping-backup` | as `ping-backup` |
| `/etc/onyourleft/ntfy-url` | the ntfy topic's URL that login pushes and the daily check send to | make a new topic (a long random name), subscribe your phone to it, write its URL here, unsubscribe from the old one, and change the ntfy contact point in Grafana Cloud | no login push arrives until the file and the phone agree |
| `/etc/onyourleft/healthchecks-url` | the daily check's ping URL | as `ping-backup` | the daily check's healthchecks.io alert fires until the new URL is pinged |

### 1.2 Held off the box

| Secret | Where it lives | How to rotate | What stops meanwhile |
| --- | --- | --- | --- |
| the release signing key | your own computer and its backups ([vps.md 6.1](vps.md#61-once-the-release-key)) | make a new key; commit its fingerprint in `release-key-fingerprint.txt`; deploy a tag signed by the **old** key that carries the new fingerprint; import the new public key on the box | if the old key is compromised, do not deploy with it: rebuild the box (section 2) and set the new fingerprint by hand |
| the ops user's sudo and break-glass password | the password manager | `sudo passwd <ops user>` over the tailnet | nothing |
| your SSH key | your own computer | add the new public key to `~/.ssh/authorized_keys`, log in with it, remove the old line | nothing, if the new key is added first |
| the box's tailnet node key | Tailscale, on the box | remove the node in the Tailscale admin console and run `sudo tailscale up --ssh=false` on the console | SSH to the box until it joins again: use the provider's web console |
| the B2 account's master key | the password manager only, never the box | make a new one in the B2 console; the box's key is separate and keeps working | nothing on the box |
| the drill's read-only B2 key | the drill machine's `secrets-restic/`, and the password manager | as the box's key, with only `listBuckets`, `listFiles` and `readFiles` | the drill until the new key is written |
| the drill athlete's key (`OYL_DRILL_KEY_FILE`) | the drill machine only | `drill.ts keygen`, and register the new key on the restored instance at the next drill | the drill until it is registered |
| the provider accounts (server, DNS, mail, storage, monitoring) | the password manager, each with a passkey or hardware key and no SMS ([vps.md 1](vps.md#1-before-you-create-the-first-provider-account)) | change the password and the recovery codes in the provider's console; revoke every API token and make the ones you need again | whatever an API token was for, until it is made again |
| Caddy's ACME account key and certificate keys | the `caddy_data` volume on the box | stop Caddy, remove the volume, start Caddy: it registers a new account and is issued new certificates; update the CAA record's `accounturi` first | HTTPS until the certificate is issued, which is seconds when the CAA record names the new account, and refused when it does not |
| every MCP connection and API token an agent used during setup | the agent's user-scope config and the provider's console | revoke them; none is made again (section 4) | nothing the box needs |

## 2. Incident: the box may be compromised

When an alert, a login push you did not cause, or anything else says somebody else may be on the box.
Do it in this order, by hand, from your own computer. **No agent session runs on the box** once the first
invite is sent ([the hosted deploy rules, section 9](../agents/instance.md#9-no-agent-on-the-box-after-the-first-invite)).

1. **Stop Caddy**, over the tailnet or the provider's web console:
   `sudo docker compose stop caddy`. Riders are no longer reached and nothing more leaves through the
   instance; the box stays up for the next step. If the box is not answering, power it off in the
   provider's console instead.
2. **Image the disk** in the provider's console (a snapshot of the whole disk) before anything on it
   changes, and keep that image out of every backup set. It is evidence, and it holds the secrets and
   riders' data: treat its access as the box's.
3. **Rotate every secret** in section 1, starting with the provider accounts and the release key's
   status. A new box gets new values for every file in 1.1: none is copied from the old box.
4. **Restore to a new box**: bootstrap a fresh VPS ([vps.md 3](vps.md#3-bootstrap-the-box)), deploy the
   last signed tag you trust, restore the newest restic snapshot from before the incident (the restore
   drill's steps, [vps.md 8.5](vps.md#85-the-restore-drill-monthly)), move DNS, run `check.sh` both ways,
   then delete the old box once its image is kept.
5. **Notify** as the breach runbook says ([#3515](https://github.com/openzigs/onyourleft/issues/3515)):
   the supervisory authority within 72 hours of becoming aware where the law requires it, and riders
   without undue delay when the breach is likely to put them at high risk. Write what happened, what
   data, and what was done, with no value from the deployment in any public text.

**End every rider session and every outstanding invite** on the restored instance once it is restored
and before riders reach it: a token or invite code read on the old box while it served still works on
the restored copy (the database holds only each one's hash, so the copy itself leaks none).
`docker compose exec instance node src/operator/cli.ts rider-tokens revoke` revokes every rider session
and voids every unused invite in one transaction, and logs the two counts
([Operating](../operating-an-instance.md#after-a-restore-from-a-compromise-end-every-rider-session-and-invite),
[#3886](https://github.com/openzigs/onyourleft/issues/3886)). Riders sign in again with their device
keys; mint again any invite you still want sent.

## 3. Egress allow-list

Every destination the box sends traffic to, by role and not by account. Anything else leaving the box is
unexpected. The alert rule **"The box sent more than 4 GiB in an hour"** (`oyl-egress-volume` in
`apps/instance/deploy/alerting/rules.yaml`, [#3732](https://github.com/openzigs/onyourleft/issues/3732))
watches the volume: the ceiling's room traffic and a copy of the data are both well under it, so an
alert there is either a load you expected or data leaving the box.

| Role | Who sends it | When |
| --- | --- | --- |
| riders' answers (HTTPS and room sockets, 443) | Caddy | always: the bulk of the traffic |
| Ubuntu's archive and security mirrors | apt, unattended-upgrades | daily |
| Docker's and Tailscale's apt repositories | apt, unattended-upgrades | daily |
| Tailscale's coordination and relay servers, and the tailnet peers | tailscaled | always |
| the time servers (NTP) | systemd-timesyncd | always |
| the provider's DNS resolvers | the host and Docker | always |
| Let's Encrypt's ACME API | Caddy | at issue and renewal, about every 60 days |
| the git host of this repository | `deploy.sh` (`git fetch` of the tag and `main`) | at each deploy |
| the image registries (the project's mirror and Docker Hardened Images, with the signing key and attestations) | `docker build`, `cosign`, `regctl`, `verify-dhi-image.sh` | at each deploy |
| the npm registry | the instance image's `pnpm install` in `docker build` | at each deploy |
| the vulnerability database | `trivy`, in the deploy's image scan | at each deploy |
| the B2 bucket's S3 endpoint | restic | every 6 hours, and the weekly check |
| Grafana Cloud's Prometheus push endpoint | Alloy | always, every scrape interval |
| healthchecks.io | the daily check, restic's timers | daily and every 6 hours |
| the ntfy server | the login push, the daily check | at each SSH login, `sudo` or failed check |
| the mail relay (SMTP) | the instance, with email recovery on ([#3508](https://github.com/openzigs/onyourleft/issues/3508)) | at each recovery or sign-in mail |
| the AI model provider | the instance, for a rider's own hosted model key or the instance's analysis model ([#3513](https://github.com/openzigs/onyourleft/issues/3513)) | at each analysis job, when one is configured |

## 4. Go/no-go before the first invite

**Nothing is invited until every line is ticked.** Record each as `PASS` or `FAIL` with its timing in the
pull request or your private notes; never the raw output.

- [ ] `check.sh --outside <host>`: every line `PASS`, from a network with IPv6, including
      `security.txt is valid and more than 30 days from expiry`.
- [ ] `check.sh --inside`: every line `PASS`.
- [ ] `smoke.sh` on the box with the real stack down: every line `PASS`, the Caddy error-log test
      among them ([vps.md 5.4](vps.md#54-prove-it-smokesh)).
- [ ] The alerting fire drill ([vps.md 7.3](vps.md#73-set-it-up)): the email, the ntfy push and the
      uptime monitor each fired, with their timings.
- [ ] The restore drill ([vps.md 8.5](vps.md#85-the-restore-drill-monthly)): `PASS` this month.
- [ ] [#3513](https://github.com/openzigs/onyourleft/issues/3513)'s ceiling proven: the per-rider quotas
      and the monthly AI spend ceiling, with its alarm seen to fire.
- [ ] [#3515](https://github.com/openzigs/onyourleft/issues/3515)'s privacy policy section, consent and
      breach runbook published.
- [ ] [#3508](https://github.com/openzigs/onyourleft/issues/3508)'s mail budget set, and a mail
      budget refusal seen to alert.
- [ ] Every MCP connection and API token an agent used during setup revoked, in each provider's console
      and in the agent's user-scope config.
- [ ] **No agent session on the box from then on**: nothing but you reaches it, by any route.
- [ ] The setup log is in your private notes, and nothing of it is in the repository, an issue or a
      pull request.
