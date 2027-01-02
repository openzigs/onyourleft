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
`/etc/onyourleft/`): `apps/instance/deploy/vps/runbooks.test.sh` derives the secret files that every file
in the VPS deploy folder and its subfolders reads (any folder whose name says secret, directly or through
a variable or function that holds it, any `/run/secrets/` mount, other volume target or top-level Compose
secret, `/etc/onyourleft/`) and that `apps/instance/src` names (every `*_FILES` map, every constant or
class field named `*_FILE`, `*_FILE_NAME`, `*_FILENAME`, `*_FILEPATH` or `*_PATH`, and every `join`,
template or `+` of the secrets folder), and fails if one of them is missing from this table. A path it
cannot read whole fails it too, and so does any line still naming a secret beside a path that nothing
read ([#3889](https://github.com/openzigs/onyourleft/issues/3889),
[#3894](https://github.com/openzigs/onyourleft/issues/3894)).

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
| `secrets/ntfy-url` | the instance's copy of `/etc/onyourleft/ntfy-url-instance`, a topic of its own: where it pushes admin sign-ins, passkeys and new reports ([vps.md 7.5](vps.md#75-what-the-instance-pushes)). **Never the box's topic** | `alerting.sh` writes it from `ntfy-url-instance`; never edit it by hand. The instance reads it again within ten seconds, with no restart | no push from the instance arrives until the file and the phone agree |
| `secrets/setup-code` | the first-run setup code, while the setup is open | the instance makes a new one at every start while the setup is open; `operator setup-code` makes one now | nothing: the old code stops working |
| `secrets-alloy/remote-write-token` | the Grafana Cloud access policy token Alloy writes metrics with (`metrics:write` only) | make a new token with the same single scope, write it here, deploy the running tag again (it recreates Alloy), then delete the old token in Grafana Cloud | no metrics leave the box: every alert rule fires on no data |
| `secrets-alloy/metrics-token` | Alloy's copy of `secrets/metrics-token` | `alerting.sh` writes it from the instance's; never edit it by hand | as `secrets/metrics-token` |
| `secrets-restic/repository` | the restic repository's address on the bucket | only when the bucket changes: write the new address, `restic.sh init`, and keep the old bucket until a drill passes on the new one | backups go nowhere until `init` |
| `secrets-restic/restic-password` | the restic repository's password | **Routine only**: `restic key add` with the new password, write it here, run a backup and a drill, then `restic key remove` the old key (from a clone with both, off the box). **After a compromise, make a new repository instead**: `key add` and `key remove` change only the password that unlocks the repository's master key, and the master key, which encrypts every snapshot, stays the same, so whoever read it on the box still reads every snapshot. Write a new password and a new address (`secrets-restic/repository`), `restic.sh init`, run a backup and a drill, and delete the old repository once the incident no longer needs it | routine: nothing, if the new key is added before the old is removed, and a drill must pass before the old key is removed. After a compromise: no new backup until `init` |
| `secrets-restic/b2-credentials` | the box's B2 application key (no `deleteFiles`). **It can read the whole backup history** (`readFiles`): after a compromise it is the first credential to revoke (section 2) | make a new key with the same four capabilities on the same bucket ([vps.md 8.1](vps.md#81-once-the-bucket-and-its-key)), write it here, run `restic.sh backup`, then delete the old key. After a compromise, delete the old key first, in the B2 console | backups fail between the delete and the write; `check.sh --inside` says so |
| `secrets-restic/ping-backup` | the healthchecks.io ping URL of the 6-hourly backup | make a new check, write its URL here, delete the old check | the old check alerts as missed until it is deleted |
| `secrets-restic/ping-forget` | the ping URL of the forget and prune | as `ping-backup` | as `ping-backup` |
| `secrets-restic/ping-check` | the ping URL of the weekly `restic check` | as `ping-backup` | as `ping-backup` |
| `secrets-restic/ping-drill` | the ping URL of the monthly restore drill, on the drill machine only | as `ping-backup` | as `ping-backup` |
| `/etc/onyourleft/ntfy-url` | the ntfy topic's URL that login pushes and the daily check send to | make a new topic (a long random name), subscribe your phone to it, write its URL here, unsubscribe from the old one, and change the ntfy contact point in Grafana Cloud. `alerting.sh` sends it a test push | no login push arrives until the file and the phone agree |
| `/etc/onyourleft/ntfy-url-instance` | the URL of the instance's own ntfy topic, a second one, optional ([vps.md 7.5](vps.md#75-what-the-instance-pushes)). The instance holds a copy, so **whoever took over the instance knows it** | make a new topic (a long random name, never the box's), subscribe your phone to it, write its URL here, run `alerting.sh`, unsubscribe from the old one, and send a test push (`phone-alerts test`) | no push from the instance arrives until the file, its copy and the phone agree |
| `/etc/onyourleft/healthchecks-url` | the daily check's ping URL | as `ping-backup` | the daily check's healthchecks.io alert fires until the new URL is pinged |

### 1.2 Held off the box

| Secret | Where it lives | How to rotate | What stops meanwhile |
| --- | --- | --- | --- |
| the release signing key | your own computer and its backups ([vps.md 6.1](vps.md#61-once-the-release-key)) | make a new key; commit its fingerprint in `release-key-fingerprint.txt`; deploy a tag signed by the **old** key that carries the new fingerprint; import the new public key on the box | if the old key is compromised, do not deploy with it: rebuild the box (section 2) and set the new fingerprint by hand |
| the ops user's sudo and break-glass password | the password manager | over the tailnet, `passwd <ops user>` in a root shell (`sudo -i`) that you **keep open**; then log in from a second terminal with `ssh -o ControlPath=none`, and leave the root shell only when `sudo -k; sudo -v` there has taken the new password | nothing |
| your SSH key | your own computer | add the new public key to `~/.ssh/authorized_keys`, log in with it, remove the old line | nothing, if the new key is added first |
| the box's tailnet node key | Tailscale, on the box | remove the node in the Tailscale admin console and run `sudo tailscale up --ssh=false` on the console | SSH to the box until it joins again: use the provider's web console |
| the B2 account's master key | the password manager only, never the box | make a new one in the B2 console; the box's key is separate and keeps working | nothing on the box |
| the drill's read-only B2 key | the drill machine's `secrets-restic/`, and the password manager | as the box's key, with only `listBuckets`, `listFiles` and `readFiles` | the drill until the new key is written |
| the drill athlete's key (`OYL_DRILL_KEY_FILE`) | the drill machine only | `drill.ts keygen`, and register the new key on the restored instance at the next drill | the drill until it is registered |
| the provider accounts (server, DNS, mail, storage, monitoring) | the password manager, each with a passkey or hardware key and no SMS ([vps.md 1](vps.md#1-before-you-create-the-first-provider-account)) | change the password and the recovery codes in the provider's console; revoke every API token and make the ones you need again | whatever an API token was for, until it is made again |
| Caddy's ACME account key and certificate keys | the `caddy_data` volume on the box | stop Caddy, remove the volume, start Caddy: it registers a new account and is issued new certificates; update the CAA record's `accounturi` first. **After a compromise, also revoke the old certificates and deactivate the old account** (section 2, step 3): a new certificate does not stop whoever holds an old one's key, which was in `caddy_data`, from passing for the name until it expires | HTTPS until the certificate is issued, which is seconds when the CAA record names the new account, and refused when it does not |
| every MCP connection and API token an agent used during setup | the agent's user-scope config and the provider's console | revoke them; none is made again (section 4) | nothing the box needs |
| the git host account and its tokens | the password manager, with a passkey or hardware key and no SMS | change the password and the recovery codes; revoke every personal access token, SSH key and authorised app; check the repository's deploy keys, webhooks and Actions secrets and variables hold nothing you did not add (they should hold no deploy credential at all) | whatever a token was for, until it is made again |
| the domain registrar account | the password manager, with a passkey or hardware key and no SMS | change the password and the recovery codes; check the name servers, the DS record and the account's contact address are yours, and that the transfer lock is on | nothing, if the records are unchanged |
| the box's SSH host keys | the box, in `/etc/ssh/` | a new box makes its own. On the same box: remove `/etc/ssh/ssh_host_*`, `sudo ssh-keygen -A`, restart `ssh`. Either way, read the new fingerprint (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) **in the provider's web console**, never over the network, and compare it before you accept it | SSH from your computer refuses the box until you replace its line in `known_hosts` |
| the operator's admin sign-in: the passkeys for the admin pages, and the owner's device key | your authenticators and the owner's device | revoke each passkey (`admin-passkeys revoke <id>` on the host) and add a new one ([Operating](../operating-an-instance.md#admin-pages-on-the-server-machine)); if the owner's device may be compromised too, `owner-claim reset` and claim the instance again from a clean device. **`owner-claim reset` is not enough when `OYL_INSTANCE_OWNER_KEY` is set**: that key stays the owner whatever the reset clears, so change it in `.env` to the clean device's key, or unset it and claim from the setup page; `OYL_INSTANCE_DEPUTY_KEY`, if you set one, is the same kind of pinned key and is changed or unset the same way. Then recreate the instance, `sudo docker compose up -d instance`: `docker compose restart` does not read `.env` again. That pinned-key step applies to a home install only: the VPS `compose.yaml` passes neither `OYL_INSTANCE_OWNER_KEY` nor `OYL_INSTANCE_DEPUTY_KEY` to the instance, so on the box neither key is set and the reset and a new claim are enough. The reset also ends every admin and setup session (`rider-tokens revoke` ends neither) and clears the claimed owner, so the claim is made again afterwards ([Operating](../operating-an-instance.md#resetting-the-owner-from-the-host)) | the admin pages until a new passkey is added |
| the instance-key emergency kit | the password manager or paper, **never the box or the backups** ([Operating](../operating-an-instance.md#the-instances-secrets)) | it holds the files in `secrets/`, so it is rotated with them: after `instance-key reset`, download the new kit and destroy every copy of the old one | nothing |
| the uptime monitor's and the alerting accounts' configuration | the monitoring providers' consoles ([vps.md 7](vps.md#7-alerting-off-the-box)) | after a compromise of an account: check every monitor, check, alert rule, contact point and notification policy still points at you, and none is paused; then run the alerting fire drill again ([vps.md 7.3](vps.md#73-set-it-up)) | an alert you have not checked may not arrive |

## 2. Incident: the box may be compromised

When an alert, a login push you did not cause, or anything else says somebody else may be on the box.
Do it in this order, by hand, from your own computer. **No agent session runs on the box** once the first
invite is sent ([the hosted deploy rules, section 9](../agents/instance.md#9-no-agent-on-the-box-after-the-first-invite)).

**Do not log in to the box**, over the tailnet or the provider's web console: whoever is on it sees the
login, and the login changes the evidence. Steps 1 to 3 are all done from the providers' consoles and,
for the disk image, from another machine.

1. **Snapshot the disk** in the provider's console (an image of the whole disk) before anything on it
   changes, and keep that image out of every backup set. It is evidence, and it holds the secrets and
   riders' data: treat its access as the box's. A disk snapshot keeps no memory: what was only in
   memory (a process the attacker ran, a key they held) is lost at the next step if you power the box
   off. Take a memory capture first if the provider offers one and you want it. **Never boot the image**:
   it would start whatever the attacker left, with the box's credentials. To read it, attach or mount
   it **read-only** on another machine, never the new box.
2. **Cut the box off** at the provider's network edge: a provider firewall that drops all traffic in
   and out, or power the box off in the console. Then **remove its node from the tailnet** in the
   Tailscale admin console. **Stopping Caddy alone contains nothing**: it stops riders' traffic, but
   whoever is on the host keeps its outbound network, every credential on it and its tailnet node.
   Then check the tailnet's other devices and its access rules (the ACL policy and its tags) for what
   the box's node could reach: each device it could reach is suspect too, and any device, rule, tag or
   auth key you did not make is removed.
3. **Revoke the credentials the box holds that work from anywhere**, each in its provider's console,
   because cutting the box off does not stop a copy of them: the box's B2 key first (it can read the
   whole backup history), the Grafana Cloud metrics write token, the mail relay's credential, the
   healthchecks.io checks whose ping URLs the box holds and **both** ntfy topics (the box's and the
   instance's own: unsubscribe your phone from each, since anyone who read one can go on sending to
   it), and the instance's own model key at its AI provider if one is set (`model-key set`). Once these are revoked,
   **tell every rider to revoke the hosted model key they set on the instance**, at their own model
   provider, by whatever channel you reach them: the old box held the secret that unwraps those keys,
   and a key revoked now cannot be spent while you restore. They set a new one once the restored
   instance is back (step 6).

   In the same sitting, **revoke the old TLS certificates and deactivate the old ACME account**, off
   the box: their keys were in the old box's `caddy_data`, so whoever holds them passes for the
   hostname until each certificate expires. Mount the disk image read-only on a machine that is not
   the box (step 1), and read from its `caddy_data` the old account key (under `caddy/acme/`, in the
   account's folder under `users/`) and each certificate and its key (under `caddy/certificates/`).
   Find in the Certificate Transparency logs (crt.sh, for one) **every unexpired certificate for the
   hostname**: each one issued before the incident, and any you did not order, including any the
   attacker ordered with the stolen account key. Revoke each with reason `keyCompromise`, signing the
   request with that certificate's own key where the image holds it, and otherwise with the old
   account key, which can revoke every certificate it ordered, the attacker's too. Ansible's
   `community.crypto.acme_certificate_revoke` module signs with either of Caddy's stored PEM keys as
   they are: `private_key_src` for a certificate's key or `account_key_src` for the account key, with
   `certificate`, `revoke_reason: 1` (`keyCompromise`) and `acme_directory` set to Let's Encrypt's
   production directory, `https://acme-v02.api.letsencrypt.org/directory` (the module's default is
   the staging server). With a certificate's own key,
   `certbot revoke --cert-path <certificate> --key-path <its key> --reason keyCompromise` does the
   same. **Revoke everything the old account key has to revoke before you deactivate it**: a
   deactivated account revokes nothing. Then deactivate it with the same collection's `acme_account`
   module (`state: absent`, `account_key_src` the old account key, the same `acme_directory`), and
   delete every copy you made of either key. Do it now, before step 7 takes `accounturi` off the CAA
   record.

   Revoke from another account, such as the new box's, only for a certificate whose key and whose
   ordering account's key the image does not hold: Let's Encrypt may record a revocation from an
   account that did not order the certificate as `cessationOfOperation`, not `keyCompromise`, **but a
   certificate revoked for either reason beats one left valid**, so do it rather than leave the
   certificate. The new box's account can, once step 7 has named it in the CAA record and Caddy has
   its certificate, which proves its control of the hostname: revoke with the module and
   `account_key_src` the new account key, read from the new box's `caddy_data`. **Check the CT logs
   again a day later**, and revoke the same way any certificate for the hostname that you did not
   order.
4. **Rotate every other secret** in section 1, starting with the provider accounts and the release
   key's status. A new box gets new values for every file in 1.1: none is copied from the old box. The
   restic repository is new too (the `restic-password` row).
5. **Restore to a new box, with its edge closed**: bootstrap a fresh VPS
   ([vps.md 3](vps.md#3-bootstrap-the-box)) and, before anything is deployed, close its edge with a
   provider firewall rule that drops 80 and 443 in (ufw does not govern a port Docker publishes). Deploy
   the last signed tag you trust: Caddy now listens on both ports. **Before you restore anything, check
   from outside that the edge is closed**: from a network that is not the provider's and has IPv6,
   connect to 80 and 443 on the box's IPv4 address and on its IPv6 address
   (`nc -4 -vz -w 5 <IPv4 address> 443`, `nc -6 -vz -w 5 <IPv6 address> 443`, and the same for 80).
   All four must fail; if one connects, the rule does not cover that port or that address family, and
   nothing is restored until it does. **A failure proves something only where a connection could have
   succeeded**, so first run the same four commands from the same network against a host you know
   answers on 80 and 443 over both IPv4 and IPv6 (any large public site): all four must connect. If
   one does not, that network blocks the port or has no IPv6, and its failures against the box prove
   nothing: use another network. Then stop Caddy, `sudo docker compose stop caddy`: with DNS still
   on the old box every try for a certificate fails, each failure counts against Let's Encrypt's
   failed-validation limit, and Caddy waits longer and longer between tries, so it stays stopped until
   step 7. **Until step 7, start, restart or recreate only the instance**
   (`sudo docker compose up -d instance`, `sudo docker compose restart instance`). Each of these
   starts Caddy again: a whole-stack `sudo docker compose up -d`, a deploy (`deploy.sh` starts Caddy
   by design), and starting or recreating Alloy, which depends on Caddy. A reboot does not:
   `restart: unless-stopped` leaves a container you stopped stopped. Restore the newest restic
   snapshot from before the incident (the restore drill's steps,
   [vps.md 8.5](vps.md#85-the-restore-drill-monthly)). **Do not move DNS or open the edge yet**: until
   step 6 has run, every token read on the old box works on this copy, and one stolen session can mint
   a link code and link its holder's own device key.
6. **End every rider session, invite and link code** on the restored instance, with the edge still
   closed: a token or code read on the old box while it served still works on the restored copy (the
   database holds only each one's hash, so the copy itself leaks none). Over the tailnet, on the new
   box, first check its clock: `timedatectl` must report `System clock synchronized: yes`. If it does
   not, wait for it, or fix the box's time service, before you go on. The command's void does not
   depend on the clock ([#3900](https://github.com/openzigs/onyourleft/issues/3900)), but the moment
   its log entry records does, and so does every expiry the instance checks once riders are back.
   Then:

   ```bash
   sudo docker compose exec instance node src/operator/cli.ts rider-tokens revoke
   sudo docker compose restart instance
   sudo docker compose ps caddy
   ```

   The last line must show Caddy still stopped (step 5); if it is running, stop it again. The command
   revokes every rider session and voids every unused invite and link code in one transaction,
   whatever their expiry, and logs two counts, sessions and invites
   ([Operating](../operating-an-instance.md#after-a-restore-from-a-compromise-end-every-rider-session-and-invite),
   [#3886](https://github.com/openzigs/onyourleft/issues/3886)). The instance refuses a revoked token on
   its next HTTP request, but a room socket or event stream opened before stays open until it restarts:
   hence the restart. It ends no admin page or setup session (2 hours at most each): if the admin
   sign-in may be compromised, rotate it as its row in section 1.2 says. Nor does it void an email
   recovery token: one the old box mailed before the restored restic snapshot was taken works for 30
   minutes from its mailing, so the edge stays closed until 30 minutes after the restored restic
   snapshot was taken, which is almost always long past by now. Riders sign in again with their device keys; mint again any invite you still want sent.
   Then **tell every rider to replace their recovery codes** with the full reset once they are back in,
   and to set their hosted model key again (step 3): recovery codes survive the restore and never
   expire, a code spent after the restored restic snapshot was taken is unspent again in it, and a
   recovery code adds a device
   key with no session.
7. **Open the edge and move DNS.** **The new box's `caddy_data` volume is a new ACME account**, and the
   CAA record's `accounturi` still names the old one, so Let's Encrypt refuses to issue: take
   `accounturi` off the record before you move DNS, and put the new account's URI in once Caddy has its
   certificate ([vps.md 2.1](vps.md#21-dns)). Never put the old URI back: its key was on the old box.
   The old certificates were revoked and the old account deactivated in step 3. Once DNS points at the
   new box and the edge is open, start Caddy, `sudo docker compose start caddy`: a fresh start asks for
   its certificate at once. Run `check.sh` both ways, then delete the old box once its image is kept.
8. **Notify** as the breach runbook says ([`docs/hosted/breach-notification.md`](../hosted/breach-notification.md)
   for the project's hosted instance, [#3515](https://github.com/openzigs/onyourleft/issues/3515)):
   for a US service holding riders' health data, the riders and the FTC within 60 days at most, and
   sooner where a state's law says so; elsewhere, the supervisory authority within 72 hours of
   becoming aware where the law requires it, and riders without undue delay when the breach is
   likely to put them at high risk. Write what happened, what
   data, and what was done, with no value from the deployment in any public text.

### 2.1 Only the instance is compromised

This section is for when what you see points at the instance's container and at nothing on the host. Assume that everything
the container can read is known, and that everything it can write may have been changed: the data volume
and the files in `secrets/`.

**First decide: the same box, or a new one?** The same box is enough only when **all four** are true:

- No login or `sudo` push came that you did not cause, and `check.sh --inside` says `PASS` for everything
  about the host.
- You know how somebody got in, and it ends inside the container.
- You can close that way in: a signed tag that fixes it, or, if it was not in the code, a change you
  have made.
- **You know when it began, from something the container could not write**: the provider's own traffic and
  processor graphs, the off-box alerts and uptime checks, or the times Docker itself puts on the
  container's output (step 3 has the command). The container could write the rest, so no time in the
  database, the *Log* page or a file in the volume counts. Docker's output is capped in size, so one that
  starts late proves nothing about what came before. The box must also hold a snapshot of the data from
  **before** that time (step 5).

**If one is not true, or you are not sure, use a new box**: leave this section and follow section 2 from
its first step. The new box needs nothing from the steps below. If you had begun them, what you did in the
providers' consoles and on your phone still holds (the disk snapshot, the revoked credentials, the new
topic). What you wrote or restored on the old box does not: every file is made again on the new one.

**What to believe meanwhile.** The box's own pushes can still be believed: the instance was never given
their topic, and `alerting.sh` and `check.sh --inside` both fail if it is. One may not arrive, since both
topics share the box's daily quota at ntfy
([vps.md 7.4](vps.md#74-ntfys-free-quota-and-why-email-must-work)), so go by the email alerts too. **Do not
trust the instance's pushes, their silence, or its logs**: whoever holds the instance can read its topic,
send to it, or send nothing.

**On the same box**, in this order. The instance stays stopped until step 9, and riders stay out until
step 12. Work over the tailnet, in the deploy folder of the clone. Each time you log in again, start
with the `cd` again. The second command makes sure that `.env` names the running image, which every
`docker compose` command below needs. `deploy.sh` keeps it so, but an older one did not (skip it on
a box with no `.deployed`):

```bash
cd apps/instance/deploy/vps
sudo sed -i "s|^OYL_INSTANCE_IMAGE=.*|OYL_INSTANCE_IMAGE=$(sed -n 's/^image=//p' .deployed)|" .env
```

1. **Stop the instance and the backups.** Stopped, the containers and Docker's logs of them stay on the
   disk. What was only in the instance's memory or its `/tmp` is lost. The backups stop too, or they would
   replace the snapshots from before with new ones:

   ```bash
   sudo docker compose stop instance backup
   ```

2. **Close the edge**: a firewall rule at the provider that drops 80 and 443 in, over IPv4 and IPv6. Check
   it from outside with the commands in section 2 step 5. Leave Caddy, its certificates and DNS alone: the
   container could not read their keys.
3. **Keep the evidence.** Copy Docker's log of the instance, each line with the time Docker gave it, to a
   folder only root can read. A deploy in step 9 replaces the container, and its log goes with it:

   ```bash
   sudo mkdir -p -m 700 /root/incident
   sudo sh -c 'docker logs -t onyourleft-instance-1 > /root/incident/instance.log 2>&1'
   ```

   Then **take a disk snapshot** in the provider's console, as section 2 step 1 says. **Wait until the
   console says it is finished** before you go on: step 6 deletes what it is there to keep.
4. **Revoke what works from anywhere**, in each provider's console: the mail relay's credential, and the
   instance's own model key if one is set. Tell every rider to revoke the hosted model key they set on the
   instance, at their own model provider. The B2 key, the Grafana Cloud token, the healthchecks.io checks
   and the box's own topic can stay: the container could not read them.
5. **Choose a snapshot of the data, hold it and check it.** List them. Each name holds the time it was
   taken, in UTC, and those in `pre-deploy/` count too. Take the newest from before it began. If there is
   none, use a new box.

   ```bash
   backups="$(sed -n 's/^OYL_BACKUP_DIR=//p' .env)"
   sudo ls "${backups}" "${backups}/pre-deploy"
   ```

   Copy it to where no backup or deploy removes it, with its name in place of `<snapshot>`
   (`pre-deploy/<snapshot>` for one of those):

   ```bash
   sudo cp -a "${backups}/<snapshot>" /root/incident/
   ```

   Then restore it into a volume made for this check alone. The restore reads every row count and every
   file against the snapshot's own list, and must print `"integrity":true` and no error. If it does not,
   take an older snapshot from before it began, or a new box. The box needs room for a second copy of the
   data:

   ```bash
   sudo docker compose run --rm --no-deps -v onyourleft-check:/data --entrypoint node backup \
     src/operator/cli.ts restore "/backups/<snapshot>"
   sudo docker volume rm onyourleft-check
   ```

6. **Empty the data volume, then restore into it.** Only once step 3's disk snapshot is finished and step
   5's check has passed. **What is lost from the instance** is everything since the snapshot: rides synced,
   accounts made, reports, notices, room results and settings. Riders' devices still hold their rides. The
   container could write anywhere in this volume, so nothing in it is kept. The path is the volume of this
   deploy and no other; if the first command says there is no such folder, nothing was deleted, and you
   stop here and use a new box:

   ```bash
   sudo find /var/lib/docker/volumes/onyourleft_data/_data -xdev -mindepth 1 -delete
   sudo chown 1000:1000 /var/lib/docker/volumes/onyourleft_data/_data
   sudo chmod 755 /var/lib/docker/volumes/onyourleft_data/_data
   sudo ls -A /var/lib/docker/volumes/onyourleft_data/_data
   ```

   The last command must print nothing. Then:

   ```bash
   sudo docker compose run --rm --no-deps --entrypoint node backup \
     src/operator/cli.ts restore "/backups/<snapshot>"
   ```

   **If the restore stops part way**, do this step again from its first command.

   **If the snapshot is no longer in the backup folder**, restore from the copy step 5 made. The container is
   given that one folder, to read only. `<snapshot>` is the name alone here, without `pre-deploy/`:

   ```bash
   sudo docker compose run --rm --no-deps -v "/root/incident/<snapshot>:/held:ro" --entrypoint node backup \
     src/operator/cli.ts restore /held
   ```

7. **Empty `secrets/`**, all of it, and write into no file that was there: the container could write in
   this folder too. This also removes the old `instance-secret-key` and `metrics-token`, which the instance
   makes again at its next start. The folder's own owner and mode are set again too, as step 6 does for the
   data volume:

   ```bash
   sudo find secrets -xdev -mindepth 1 -delete
   sudo chown 1000:1000 secrets
   sudo chmod 700 secrets
   ```

8. **Write the new secrets.** With email recovery on, a new sending-only credential from the mail provider
   goes in its file. End each `tee` with Enter, then Ctrl-D:

   ```bash
   sudo tee secrets/smtp-password > /dev/null
   sudo chown 1000:1000 secrets/smtp-password
   sudo chmod 600 secrets/smtp-password
   ```

   For the pushes, if you use them: subscribe your phone to a **new topic**, unsubscribe from the old one,
   and write the new URL. `alerting.sh` copies it to the instance in step 11:

   ```bash
   sudo tee /etc/onyourleft/ntfy-url-instance > /dev/null
   ```

9. **Start the instance again**, with the edge still closed. With a tag that fixes it, deploy that tag
   ([vps.md 6.2](vps.md#62-deploy); from this folder, `sudo -g docker bash deploy.sh <tag>`). A deploy
   starts the backups again too, which is why step 5 made a copy. If it ends in `FAIL` and goes back to the
   old image, stop both again (step 1's command) and wait for a tag that comes up. If it worked, run the
   `sed` command above once more: it changes nothing where the deploy already named the new image. If the way in was not in the code,
   start the image you had:

   ```bash
   sudo docker compose up -d --wait instance
   ```

10. **End every session, make new instance keys, and put the settings back to yours**, before any rider is
    back:

    ```bash
    sudo docker compose exec instance node src/operator/cli.ts rider-tokens revoke
    sudo docker compose exec instance node src/operator/cli.ts instance-key reset
    sudo docker compose exec instance node src/operator/cli.ts registration clear
    sudo docker compose exec instance node src/operator/cli.ts analysis-settings clear
    sudo docker compose exec instance node src/operator/cli.ts model-key clear
    sudo docker compose exec instance node src/operator/cli.ts admin-passkeys list
    sudo docker compose restart instance
    ```

    - **Registration** is back to what `compose.yaml` says, by invite only. If you had chosen another mode,
      set it once riders are back: `registration set <mode>`.
    - **The AI model settings** are back to `.env`, with the switch for other riders off. Set again what you
      use, on the AI backend page (`/admin/analysis`), and your new model key with `model-key set`.
    - **The passkeys** listed must all be yours: remove any other with `admin-passkeys revoke <id>`.
    - **Pending registrations**: open the admin pages over SSH
      ([vps.md 5.3](vps.md#53-the-admin-pages-and-the-first-run-setup)), sign in with your passkey, and look
      at *Waiting for approval* on the Accounts page (`/admin/accounts`). Refuse each one you do not know.
    - **Roles**: on this box the owner is the only one with a role. The owner is the key claimed from the
      app, which step 12 checks, and no deputy can be set. This command must print nothing:

      ```bash
      sudo docker compose config | grep -E 'OWNER_KEY|DEPUTY_KEY'
      ```

    If the restored snapshot is less than two hours old, wait until it is: an admin session, or a recovery
    mail, from just before it still works until then.
11. **Put the box's copies right and check.** `alerting.sh` gives Alloy the new metrics token and the
    instance its new topic. The push of `phone-alerts test` must arrive on your phone under the new topic;
    skip it if you use no topic. After a deploy in step 9, build the restic image for the new tag first, or
    the last command fails on it. The last must say `PASS` throughout, but for the age of the off-box backup,
    which is put right by the next one:

    ```bash
    sudo bash restic.sh build   # only after a deploy in step 9
    sudo docker compose up -d --no-deps backup
    sudo bash alerting.sh
    sudo docker compose exec instance node src/operator/cli.ts phone-alerts test
    sudo bash check.sh --inside
    ```

12. **Let yourself in first, then the riders.** Change the provider's rule from step 2 to let in 443 from
    your own public address only. In the app, on the owner's device, pin the instance again from its new
    card (`instance-key show`), sign in, and open **Operate**. It opens only for the owner's key, and there
    is only one, so if it is there the claim is yours. **If it is not**, run `owner-claim reset` and claim
    the instance again ([Operating](../operating-an-instance.md#resetting-the-owner-from-the-host)) before
    anybody else is let in. Then remove the rule, and run `check.sh --outside <host>` from your own computer.
13. **Tell the riders**: every device must pin the instance again from its new card, every rider replaces
    their recovery codes with the full reset, and sets their hosted model key again. Send again any invite
    you still want used. Download the new emergency kit and destroy every copy of the old one. Then
    **notify** as section 2 step 8 says: the instance held riders' data, so it applies here as it does
    there. **Remove `/root/incident`** when the incident no longer needs it, and within 21 days of the
    snapshot's own date at the latest: it holds riders' data, which must not outlive the backups' own limit
    ([vps.md 8](vps.md#8-the-off-box-backup-and-the-restore-drill)).

## 3. Egress allow-list

Every destination the box sends traffic to, by role and not by account. Anything else leaving the box is
unexpected. The alert rule **"The box sent more than 4 GiB in an hour"** (`oyl-egress-volume` in
`apps/instance/deploy/alerting/rules.yaml`, [#3732](https://github.com/openzigs/onyourleft/issues/3732))
watches the volume, and an alert there is either a load you expected or something you did not.
**It does not catch a copy of the database leaving the box**: a copy of the data is well under 4 GiB,
so it fits inside one hour's allowance (or is spread over several), and to the alert it looks like
riders' traffic. Nothing on the box detects a copy leaving; the login pushes, the daily check and this
list are what you have.

The last column is the key exchange the link uses
([#3902](https://github.com/openzigs/onyourleft/issues/3902), [vps.md section 10](vps.md#10-quantum-safe-transport)):
**hybrid** is X25519 with ML-KEM-768, which a future quantum computer cannot read back from a recording;
**classical** is X25519 alone. It was measured on 2026-12-07 from a client that offered only the
hybrid group, against each provider's public endpoint (vps.md 10.3 says how). It changes when a provider
or a package changes, so measure again before you rely on it.

| Role | Who sends it | When | Key exchange (measured 2026-12-07) |
| --- | --- | --- | --- |
| riders' answers (HTTPS and room sockets, 443) | Caddy | always: the bulk of the traffic | hybrid with every client that offers it (vps.md 10.1); X25519 otherwise |
| Ubuntu's archive and security mirrors | apt, unattended-upgrades | daily | none: plain HTTP, its indexes signed |
| Docker's and Tailscale's apt repositories | apt, unattended-upgrades | daily | classical: apt's TLS (GnuTLS 3.8.3 on 24.04) has no ML-KEM, though both servers offer it |
| Tailscale's coordination and relay servers, and the tailnet peers | tailscaled | always | classical: WireGuard and the control protocol use Curve25519 |
| the time servers (NTP) | systemd-timesyncd | always | none: unencrypted |
| the provider's DNS resolvers | the host and Docker | always | none: unencrypted |
| Let's Encrypt's ACME API | Caddy | at issue and renewal, about every 60 days | classical: the server offers X25519 alone |
| the git host of this repository | `deploy.sh` (`git fetch` of the tag and `main`) | at each deploy | classical: the server offers X25519 alone |
| the image registries (the project's mirror and Docker Hardened Images, with the signing key and attestations) | `docker build`, `cosign`, `regctl`, `verify-dhi-image.sh` | at each deploy | classical from the project's mirror; Docker Hardened Images' registry offers hybrid |
| the npm registry | the instance image's `pnpm install` in `docker build` | at each deploy | classical: the server refused TLS 1.3 and agreed X25519 over TLS 1.2 |
| the vulnerability database | `trivy`, in the deploy's image scan | at each deploy | hybrid from `mirror.gcr.io`, trivy's first choice; classical from its fallback on the git host's registry |
| the B2 bucket's S3 endpoint | restic | every 6 hours, and the weekly check | classical: B2 offers X25519 alone; restic encrypts every snapshot first |
| the storage provider's native API (B2's sign-in, and the API host it answers with) | `check.sh --inside`, which reads the box's key's capabilities and the bucket's lifecycle rule there, since the S3 API cannot say | daily, from `daily-check.sh`, and at each run by hand | classical: B2 offers X25519 alone, and the host's `curl` has no ML-KEM |
| the git host's release downloads (restic's source tarball, and the asset storage the download redirects to) | `restic.sh build` | at each restic build | classical: the host's `curl` has no ML-KEM (the asset storage offers it) |
| the Go module proxy (`proxy.golang.org`), and a module's own source host for one the proxy does not have | `go build` in `restic/Dockerfile`'s build stage: restic's source tarball carries no `vendor/` folder, so the build downloads every module, each checked against the tarball's `go.sum`. The image sets no `GOPROXY`, so Go's default applies: the proxy, then `direct` | at each restic build | hybrid: Go, and the proxy offers it |
| Grafana Cloud's Prometheus push endpoint | Alloy | always, every scrape interval | hybrid: Alloy (Go) and the endpoint both offer it |
| healthchecks.io | the daily check, restic's timers | daily and every 6 hours | classical: the host's `curl` has no ML-KEM; the server offers hybrid |
| the ntfy server | the login push, the daily check | at each SSH login, `sudo` or failed check | classical: the host's `curl` has no ML-KEM; the server offers hybrid |
| the ntfy server | the instance, once it has a topic of its own ([#5124](https://github.com/openzigs/onyourleft/issues/5124)) | at an admin sign-in, a passkey, a refused change, repeated refused sign-ins, a new report or a new notice, each kind limited ([vps.md 7.5](vps.md#75-what-the-instance-pushes)) | hybrid: Node 26 and the server both offer it |
| the mail provider's SMTP submission host, over TLS on 465 or 587 ([vps.md 5.5](vps.md#55-email-recovery-optional)) | the instance, with email recovery on ([#3508](https://github.com/openzigs/onyourleft/issues/3508)) | at each recovery or sign-in mail | hybrid: Node 26 and the provider, on 465 and with STARTTLS on 587 |
| the AI model provider | the instance, for a rider's own hosted model key or the instance's analysis model ([#3513](https://github.com/openzigs/onyourleft/issues/3513)) | at each analysis job, when one is configured | hybrid: Node 26, and both providers ADR 0105 names offer it |

## 4. Go/no-go before the first invite

**Nothing is invited until every line is ticked.** Record each as `PASS` or `FAIL` with its timing in the
pull request or your private notes; never the raw output.

- [ ] `check.sh --outside <host>`: every line `PASS`, from a network with IPv6, including
      `security.txt is valid and more than 30 days from expiry`, and with `OYL_VPS_MAIL_DOMAIN` and
      `OYL_VPS_NO_MAIL_NAMES` set ([vps.md 4.1](vps.md#41-from-outside-the-box)), the mail lines among
      them.
- [ ] `check.sh --inside`: every line `PASS`.
- [ ] `smoke.sh` on the box with the real stack down: every line `PASS`, the Caddy error-log test
      among them ([vps.md 5.4](vps.md#54-prove-it-smokesh)).
- [ ] The alerting fire drill ([vps.md 7.3](vps.md#73-set-it-up)): the email, the ntfy push and the
      uptime monitor each fired, with their timings.
- [ ] The instance's own phone alerts ([vps.md 7.5](vps.md#75-what-the-instance-pushes)): it has a topic of
      its own, and the push of `phone-alerts test` arrived under it. With no topic both scripts say `PASS`,
      and nobody is told that the admin pages have shown many riders.
- [ ] The restore drill ([vps.md 8.5](vps.md#85-the-restore-drill-monthly)): `PASS` this month.
- [ ] The provider's automatic disk backup keeps images by age, 7 days or fewer (not 7 images by count),
      read in its console. A pre-deploy snapshot lives 21 days (`restic.sh backup` removes it, every
      6 hours), and the privacy policy's 30 days count on both ([vps.md 8](vps.md#8-the-off-box-backup-and-the-restore-drill)).
- [ ] [#3513](https://github.com/openzigs/onyourleft/issues/3513)'s ceiling proven: the per-rider quotas
      and the monthly AI spend ceiling, with its alarm seen to fire.
- [ ] [#3515](https://github.com/openzigs/onyourleft/issues/3515)'s privacy policy section, consent and
      breach runbook published.
- [ ] Every row of [the processing record](../hosted/processing-agreements.md) that receives rider data
      has its agreement **dated**: OVHcloud, Backblaze, Resend, and the AI model service.
- [ ] The AI model service is **named** in the privacy policy's hosted section, and its account is
      set to **zero data retention only**: endpoints that keep prompts for safety ("Safety
      Retention") are not allowed for any model, and prompt logging and the use of inputs are off.
      All of it was read back in that provider's console, before Share mode is turned on.
- [ ] `/legal` on the hosted instance shows a contact address, and `/terms` serves the hosted terms
      ([`docs/hosted/terms-of-service.md`](../hosted/terms-of-service.md)) with their version: every
      rights request, appeal and question in the hosted pages is sent to `/legal`.
- [ ] Every promise the hosted pages make is true of the build on the box, read against them line by
      line: among them, that write-ups, the AI pacer and the AI bots are the only AI on the project's
      key, that no picture is ever sent on it, with no local picture model configured on the box, and
      the 30-day backup bound, which holds only once
      [#3980](https://github.com/openzigs/onyourleft/issues/3980)'s pruning of pre-deploy snapshots is
      merged and on the box.
- [ ] A monthly reminder is set up for [section 5](#5-a-deletion-request)'s notice on the first day
      of each month, and you know where OVHcloud, Backblaze and the AI model service each take one.
- [ ] [#3508](https://github.com/openzigs/onyourleft/issues/3508)'s mail budget set, and a mail
      budget refusal seen to alert.
- [ ] With email recovery on, [vps.md 5.5](vps.md#55-email-recovery-optional) done: tracking off and
      read back, and the first real mail read (the code as typed text, no link, SPF, DKIM and DMARC
      passing, and in its raw source, **decoded** as step 6 says (the body is base64), the text and
      code unchanged and no rewritten link).
- [ ] `OYL_INSTANCE_USERNAMES=required` applied ([vps.md 5.5](vps.md#55-email-recovery-optional),
      step 7), so the first rider invited gives the health-data consent and its date.
- [ ] `OYL_INSTANCE_ADMIN_RIDER_PAGES` is `'on'` in `apps/instance/deploy/vps/compose.yaml`, as it ships,
      `OYL_INSTANCE_ADMIN_PAGES=on` is in `.env`, without which there are no admin pages at all, and
      **Riders** opens on them with a confirmed passkey. `/privacy` on the hosted instance
      says what those pages show the owner, and that looking riders up is logged.
- [ ] `OYL_INSTANCE_SIGN_IN_RECORDS` and `OYL_INSTANCE_COUNTRY_FILE` are `'off'` in the same file, as it ships.
      Turning the records of sign-ins on is a reviewed change to that file, made once the words about them in
      [ADR 0130](../adr/0130-administering-riders-from-a-computer.md) D-11 are published.
- [ ] Every MCP connection and API token an agent used during setup revoked, in each provider's console
      and in the agent's user-scope config.
- [ ] **No agent session on the box from then on**: nothing but you reaches it, by any route.
- [ ] The setup log is in your private notes, and nothing of it is in the repository, an issue or a
      pull request.

## 5. A deletion request

The instance deletes an account at once, from the rider's own *Delete my account on this instance*.
**On the hosted instance that is the only way an account is deleted** (#3982): a deletion cannot be
undone, and an email proves too little — a From address can be forged, and a mailed recovery code is
a live credential in two mailboxes. So every request that reaches the address on `/legal` is
handled the same way, whoever it seems to come from:

- **Every sender gets one fixed reply**, word for word the same whether or not an account exists and
  whatever the mail says or offers, so that it says nothing about whether one does: *"We act on a
  request about an account only in the app. Sign in to it with Recover my account on the app's
  Connect screen, then delete your account or export your data on the Instance screen. If you sent a
  recovery code by email, replace your codes in the app."*
- **The reply is always a new message** to the address the request came from. Never press Reply,
  never write to a Reply-To address, and never quote the incoming mail.
- **Do nothing on proof offered by email**: not an ID, not ride details, not a name. None of it shows
  that the account is the sender's. Delete nothing on an email, and send no personal data by email:
  a rider sees what the instance holds through the account export in the app.
- **A recovery code sent by mail is never looked up or used.** Never ask for one, never run
  `account-erase` on one, and delete the mail.

A request that cannot be authenticated need not be acted on, as the project reads RCW
19.373.040(1)(e) (a reading, not legal advice), so the fixed reply is the whole answer.

**An appeal gets a second fixed text**, word for word the same for everyone, sent the same way: a new
message, with nothing of the incoming mail quoted. *"An email cannot show that an account is the
sender's, so our answer stands. If you disagree, you can complain to the Washington State Attorney
General, at <https://www.atg.wa.gov/file-complaint>."*

What the instance cannot reach is the
copy a processor holds, in a backup above all. As the project reads Washington's My Health My Data
Act (RCW 19.373.040; a reading, not legal advice, and not yet checked by a lawyer), each processor
the data was shared with is to be told of each deletion request, and the hosted pages promise it
([Consumer Health Data page](../hosted/consumer-health-data.md), **To have it deleted**).

1. **On each deletion request, send each processor we shared the data with a notice that names no
   rider**: for the project's hosted instance, OVHcloud (the server and its own automatic backup),
   Backblaze (the encrypted backup copy) and the AI model service
   ([the processing record](../hosted/processing-agreements.md)). Say that a deletion request was
   received on that date, and that the copies they hold for the instance, backups included, are to
   be gone as their backups age out, and never more than six months after the request, as the
   hosted pages say. Never put a name, an email address, an account id or a recovery code in it.
   An emailed request that got only the fixed reply above is not one: nothing was deleted, so it
   sends no notice of its own. A deletion the rider then makes in the app is covered by the monthly
   notice below.
2. **A rider's own deletion in the app tells you neither who nor, reliably, whether**, by design:
   the database keeps no record of it. On an instance that holds keys, as the hosted one does, the
   request reaches the server sealed, so the request log and the `oyl_http_requests_total` metric
   record it only as `POST /v1/sealed`, the same as every other sealed request. A `/v1/account` line
   or count is an unsealed attempt that was refused, not a deletion. So every month, whether or not
   you know of a deletion, send a notice on the first day of the month as well: say that accounts
   may have been deleted in the app between the first and the last day of the month before, naming
   those dates, and that their copies go the same way as in step 1.
3. **Record the fact and the date** of each notice, and to whom it went, in your private notes, with
   the date of the request or the period it answers. Nothing that names the rider.

Resend, the mail provider, gets no notice: it receives no consumer health data (an email address,
the codes it mails and notices about the account), and it deletes its sent mail after 30 days.
