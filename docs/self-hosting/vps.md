# Running the instance on a VPS

This guide sets up a plain Ubuntu LTS virtual server for an instance that riders reach over the public
internet, with TLS on the box itself ([#3507](https://github.com/openzigs/onyourleft/issues/3507)). It
is written for any self-hoster, and it names no provider and no host: wherever a value is yours, it says
`<host>`, `<ops user>` or `<box address>`.

It covers the accounts and the host (hardening the accounts before you create any, the bootstrap that
hardens the box, and the checklist that proves it), then the compose stack: the instance behind
Caddy, which ends TLS on the box, the deploy of a signed tag (section 6), alerting off the box
(section 7), and the off-box backup with its monthly restore drill (section 8). The runbooks (secrets
rotation, an incident, the egress allow-list and the go/no-go list before the first invite) are in
[`vps-runbooks.md`](vps-runbooks.md) (section 9). Section 10 says which links use quantum-safe key
exchange, and how the checklist proves it.

**Your setup log stays in your own private notes**: which accounts, addresses and names you used is a
record of the real deployment, and none of it goes in the repository, an issue or a pull request. This
guide contains none of it.

## 1. Before you create the first provider account

Do this **before** you open an account with a server, DNS, mail or storage provider. Those accounts are
where the box and its data are controlled, and the mailbox that receives their reset links controls
all of them.

1. **The root mailbox first.** Use one mailbox for every provider account. Add a **passkey or a
   hardware security key** to it, and turn off SMS as a sign-in or recovery method: a phone number can
   be moved to another SIM by anybody who talks the carrier into it.
2. **Every provider account the same way.** When you create each account, add a passkey or hardware key
   at once, before you add a payment method or create anything. **No SMS fallback.** Where a provider
   offers only an authenticator app, use that, and still no SMS.
3. **Recovery codes offline.** Print each account's recovery codes, or write them down, and keep them
   somewhere that is not the computer or the password manager they would rescue you from.
4. **Passwords in a password manager**, a different random one for every account.

None of this is ever written in the repository, an issue or a pull request: not the mailbox, not the
account names, not the provider's account or project IDs (the hosted deploy rules in
[`docs/agents/instance.md`](../agents/instance.md#hosted-deploy-rules-3727-epic-3504)).

## 2. What you need

- A VPS running **Ubuntu 24.04 LTS** (or a later LTS), with an IPv4 and an IPv6 address.
- An **ops user** on it that you log in as: the image's default user, or one you create. It needs your
  SSH public key in `~/.ssh/authorized_keys` and membership of the `sudo` group, which a provider's
  default user often lacks (section 3.1, step 2 adds it). The bootstrap creates no user, changes no
  group and touches no key.
- The ops user **must not be in the `docker` group or the `lxd` group**. Each is root without a
  password: anyone in it can start a container that mounts `/`. That is why every Docker command below
  runs with `sudo`. `lxd` counts even with no LXD on the box, because Ubuntu ships `lxd-installer`,
  which installs it on demand. The bootstrap stops if the ops user is in either group (section 3.1,
  step 2 takes it out). Outside them, a stolen SSH key is not root on its own: root also takes the sudo
  password, which is in your password manager, and every `sudo` sends a push (section 7). **A provider's
  stock image does not start that way**: its default user is root without a password until you do
  section 3.1, step 2.
- A **Tailscale** account (the free Personal plan is enough) and Tailscale on the computer you work
  from. After the bootstrap, SSH to the box works **only over the tailnet**. A tailnet node's key
  **expires** by default, and when the box's key expires it drops off the tailnet and SSH is gone until
  you use the console. Once the box has joined, turn key expiry off for it in the Tailscale admin
  console, or put the expiry date in your calendar.
- The provider's **web console** for the box. It is your break-glass route if the tailnet is ever down.
- A checkout of this repository on the box (`git clone`), so you have `apps/instance/deploy/vps/`.

### 2.1 DNS

At your DNS provider, for the hostname riders reach (`<host>`):

1. **An A and an AAAA record naming the box, DNS only, never proxied.** TLS ends on the box, so the
   records must name the box itself, not a CDN in front of it. A proxied record would also make every
   rider arrive from the CDN's addresses, and the instance would believe none of them (see
   [Operating](../operating-an-instance.md#behind-caddy-on-a-vps-the-clients-address-and-the-logs)).
   `check.sh --outside` fails a record that resolves into Cloudflare's ranges.
2. **A CAA record** that lets only Let's Encrypt issue for the name, pinned to **your** ACME account
   and to the validation methods Caddy uses:

   ```text
   <host>.  CAA  0 issue "letsencrypt.org; accounturi=<your ACME account URI>; validationmethods=http-01,tls-alpn-01"
   ```

   Caddy registers its ACME account on its first start, in the `caddy_data` volume; its log names the
   account URI then. Until you know it, start with the record without `accounturi`, and add it as soon
   as Caddy has its certificate. The account URI is a deployment value: it goes in your DNS and your
   password manager, never in the repository, an issue or a pull request. A new `caddy_data` volume is
   a new account: change the record first ([the runbooks](vps-runbooks.md#12-held-off-the-box)).
3. **DNSSEC on**, at the DNS provider and with the DS record at the registrar, so that a validating
   resolver can tell your records from forged ones. `check.sh --outside` asks a validating resolver
   and fails without its AD flag.
4. **No mail as `<host>`, nor as any name you do not send from** ([#3906](https://github.com/openzigs/onyourleft/issues/3906)).
   `<host>` is the name riders trust most, so mail forged from it must be held back, whether or not
   the instance sends mail (section 5.5 sends from a subdomain of its own). Publish DMARC on the
   organisational domain (`<your domain>`, the name you registered) with a policy for the names below
   it, and an SPF record that lets no server send on every name that sends no mail, `<host>` included:

   ```text
   _dmarc.<your domain>.  TXT  "v=DMARC1; p=reject; sp=reject"
   <host>.                TXT  "v=spf1 -all"
   ```

   `sp=` covers every name below `<your domain>` with no DMARC record of its own, `<host>` among them.
   If `<your domain>` already sends mail you have not checked, start its `p=` at `quarantine` and move
   it to `reject` once the reports show it passing. `sp=reject` can stand from the start: a name below
   `<your domain>` that does send mail, as the mail subdomain of section 5.5 does, gets a DMARC record
   of its own first, and that record governs it. Give the same `v=spf1 -all` record to **every
   other name that sends no mail**, `<your domain>` itself among them if no mailbox sends from it
   ([#3735](https://github.com/openzigs/onyourleft/issues/3735)). `check.sh --outside` reads them back:
   it fails unless a DMARC record is found from `<host>` up to its domain and each one found holds mail
   back (`p=` and `sp=` `reject` or `quarantine`, no `pct=` below 100), unless `<host>` has one SPF
   record, `v=spf1 -all`, and unless the domain's own record says `sp=reject` in so many words: that
   line stays red while its `sp=` is still `quarantine` or left to `p=`. Name the other names that send no mail
   in `OYL_VPS_NO_MAIL_NAMES` (section 4.1), or `none` if there are none, and it checks each of them for
   `v=spf1 -all` too; left unset, that line fails.

## 3. Bootstrap the box

`apps/instance/deploy/vps/bootstrap.sh` hardens the box. It is idempotent: run it as often as you like,
and a run on a box that is already as it leaves it changes nothing. It prints one `PASS` or `FAIL` line
per step, `(changed)` when the step changed something, and never an address or a secret.

What it does, in short (the script's header says why for each):

- adds the Docker and Tailscale apt repositories with their signing keys **pinned by fingerprint**, and
  stops if a downloaded key does not match; nothing is ever piped into a shell;
- installs Docker, Compose, Tailscale, ufw and unattended-upgrades, and turns on unattended upgrades
  for Ubuntu's security updates and the Docker and Tailscale repositories;
- sets Docker's log driver to `local` with a size cap, with IPv6 on, and makes a port a container
  publishes bind **loopback** unless its compose file names a public address. **ufw does not govern a
  port Docker publishes**: Docker writes its own firewall rules, past ufw's. So the loopback default is
  what keeps a published port private, and a compose file names `0.0.0.0` only for 80 and 443;
- caps how many connections one source may hold open to 80 and 443 at once: 256 from one IPv4 address
  or one IPv6 /64, and 1 024 from one IPv6 /48 (one client may be routed a /56 or a /48), refused with
  a TCP reset above that, first in Docker's `DOCKER-USER` chain for both families (ufw does not see a
  published port's traffic). Enough idle connections from one address would otherwise stop Caddy
  answering anyone else. No packet is logged. A unit, `onyourleft-connection-cap.service`, puts the
  rules back each time Docker starts, and tries again until it works, after 30 seconds at first and
  every 5 minutes in the end. It adds the new rules before it removes an old one; only a chain that
  holds more than twice the cap's rules first loses its exact copies, keeping one of each, so the
  trim never removes a rule of the cap that is the only one of its kind. The cap needs `iptables` and
  `ip6tables` on the nft backend, as Ubuntu 24.04 ships them (on iptables-legacy, Docker starting a
  container can reset its counts): if `iptables --version` says `legacy`, run
  `sudo update-alternatives --set iptables /usr/sbin/iptables-nft` and the same for `ip6tables`
  (`/usr/sbin/ip6tables-nft`), then reboot. Caddy also closes a connection that sends no request
  header within 10 seconds;
- turns off core dumps and swap, and the services listed in the script that a server does not need;
- hardens sshd: keys only, no root login, only the ops user. It runs sshd as `ssh.service` instead of from
  Ubuntu's `ssh.socket`, ends an old sshd that still holds port 22, and keeps open sessions. Then it asks
  the new sshd for its host key, at every address sshd listens on, and if one does not answer it puts
  the previous arrangement back;
- sets up ufw for IPv4 and IPv6 (it stops if `/etc/default/ufw` does not say `IPV6=yes`): deny
  incoming, allow 80/tcp and 443/tcp, allow 22/tcp **only on the tailnet**, logging off. It compares
  rules by what they mean, not by how ufw words them, and never deletes the tailnet SSH rule;
- turns off Tailscale SSH (SSH is OpenSSH, over the tailnet).

### 3.1 The first run

1. Log in to the box as the ops user, the way the provider gives you (public SSH).
2. **Break-glass password first, then make root need it**
   ([#5067](https://github.com/openzigs/onyourleft/issues/5067)). SSH password login stays off: the
   password is for `sudo` and for the provider's web console, your way in if the tailnet ever fails.
   The bootstrap checks that one is set, never reads it, and **does not close public port 22 without
   it**.

   A stock Ubuntu image gives its default user a sudo rule with **no password** (cloud-init writes it to
   `/etc/sudoers.d/90-cloud-init-users`), so a stolen SSH key alone is root. The same user has a locked
   password and is not in the `sudo` group, so removing the rule first would leave no way to root. Do it
   in this order:

   1. In the SSH session, open a root shell and **keep it open until the end of this step**. Add the
      ops user to the `sudo` group, then set a long random password on it and keep that in your password
      manager. `passwd` comes last because it would read any line pasted after it:

      ```bash
      sudo -i
      usermod -aG sudo <ops user>
      passwd <ops user>
      ```

      Then list the user's groups, and take it out of `docker` and `lxd` (section 2) if either is there:

      ```bash
      id -nG <ops user>
      gpasswd -d <ops user> lxd      # only if the list names it
      gpasswd -d <ops user> docker   # only if the list names it
      ```

   2. **Prove the password from a second terminal**, while the rule is still there. Log in as in item 1 with
      `-o ControlPath=none` added: without it, an SSH config that shares connections reuses the first
      login and its old groups.

      ```bash
      ssh -o ControlPath=none <ops user>@<the address or tailnet name you logged in with>
      ```

      Then, in that session:

      ```bash
      id -nG             # must name sudo, and neither docker nor lxd
      sudo -k; sudo -v   # must ask for the password, take it, and print nothing
      ```

      `sudo -v` asks here although `sudo true` does not yet, because the `sudo` group's own rule wants the
      password. If it refuses the password, set it again in the root shell. **If it asks for nothing, or
      `id` does not name `sudo`, stop and leave the rule where it is**: put the group or the password right
      in the root shell, log in again with that same `ssh` command, and prove it again.
   3. Only then, in the root shell, find every rule that asks for no password. Check a copy of the rules
      without cloud-init's file, and go on only if every line ends in `parsed OK`:

      ```bash
      grep -rnE 'NOPASSWD|!authenticate|exempt_group' /etc/sudoers /etc/sudoers.d
      rm -rf /root/sudoers-new /root/sudoers-new.conf   # a copy left by an earlier try
      cp -a /etc/sudoers.d /root/sudoers-new
      rm /root/sudoers-new/90-cloud-init-users
      sed 's#/etc/sudoers\.d#/root/sudoers-new#' /etc/sudoers > /root/sudoers-new.conf
      visudo -c -f /root/sudoers-new.conf
      ```

      Then move the real file out, which takes effect at once, and read what sudo now allows:

      ```bash
      mv /etc/sudoers.d/90-cloud-init-users /root/
      visudo -c                # must still say parsed OK
      sudo -l -U <ops user>    # must list (ALL : ALL) ALL, and none of the three words above
      ```

      If one of the three words is still there, another file has a rule for the ops user. Take it out with
      `visudo -f <file>`, which checks the file before it saves it.
   4. In the second terminal, prove that root now needs the password:

      ```bash
      sudo -k; sudo -n true   # must fail, and say a password (or authentication) is required
      sudo true               # must ask for the password, take it, and print nothing
      ```

      If either is wrong, put the rule back from the root shell, which is still root:
      `mv /root/90-cloud-init-users /etc/sudoers.d/`. Leave the root shell only when both are right, and
      run `rm -r /root/sudoers-new /root/sudoers-new.conf` in it first.

   **If you are ever locked out of `sudo`**, your provider's rescue system is the way back: it boots the
   box from another disk and logs you in as root there. Mount the box's root partition at `/mnt`, and run
   these **one at a time**:

   ```bash
   chroot /mnt usermod -aG sudo <ops user>
   ```

   ```bash
   chroot /mnt visudo -c     # must say parsed OK
   ```

   ```bash
   chroot /mnt passwd <ops user>
   ```

   Then unmount it and boot normally again.

   To undo the whole step instead, run `mv /mnt/root/90-cloud-init-users /mnt/etc/sudoers.d/` there. That
   makes the ops user root without a password again, so do this step again afterwards.

   **After a restore of the whole disk or a move to a new server, run `check.sh --inside` (section 4.2)
   before anything else**: cloud-init runs its first-boot steps again when the instance ID changes, which can
   write the rule back and lock the password again. **After `cloud-init clean`, run it after the first
   restart**, not before: the steps run again at that restart. If the `sudo` line FAILs, do this whole step
   again, with a new password. **A rebuild from the provider's stock image** is a new box: start at section 3
   again.

   Nothing the project runs needs `sudo` without a password: its timers run as root from systemd, the
   login push runs from PAM, and `oyl-release` asks you for the password and sends it (section 6.4). What
   changes for you is that every `sudo` you type asks for it, and a `sudo` in a one-line `ssh` command
   needs `ssh -t`.

   The bootstrap **does not remove the rule for you**. It can see that a password is set, but not that
   the one in your password manager works. With a wrong one and the rule gone, the box would have no way
   to root. It prints `FAIL sudo asks the ops user for a password` until the rule is gone, and so does
   `check.sh --inside` (section 4.2), every day once section 7 is set up.

   Both read sudo's own answer (`sudo -l -U <ops user>`), so a rule counts in whichever file it is and
   however it names the user: by name, group, user ID, alias or `ALL`. A rule for one command counts too,
   because many commands are a way to root. The `docker` and `lxd` groups have a line of their own in
   `check.sh --inside`, and the bootstrap stops at either. **Neither covers** other users' rules or
   groups, changed PAM or polkit settings, or how long sudo remembers a password.
3. Sign the box in to your tailnet. This prints a sign-in link to open in your browser:

   ```bash
   sudo tailscale up --ssh=false
   ```

   (If Tailscale is not installed yet, run the bootstrap once first: it installs Tailscale and then
   stops with `FAIL tailnet signed in`, which is this step.)

4. Run the bootstrap:

   ```bash
   sudo OYL_VPS_OPS_USER=<ops user> bash apps/instance/deploy/vps/bootstrap.sh
   ```

5. **The bootstrap window.** Public port 22 stays open until the script sees you logged in as the ops
   user **over the tailnet**, and sees ufw's SSH rule for the tailnet loaded (`ufw status`), so that it
   can never lock you out. When it asks, open a second terminal
   on your own computer and log in over the tailnet:

   ```bash
   ssh <ops user>@<the box's tailnet name>
   ```

   The script waits up to 15 minutes (`OYL_VPS_PROOF_WAIT_SECONDS`). Once it sees the login it closes
   public port 22 and moves sshd onto the tailnet only. If you miss the wait, port 22 stays open: run
   it again.

6. **Log out of the public session** and run the bootstrap once more, **from the tailnet session**.
   That run purges `auth.log`, the login records and the journal, so no address from the window is left
   on disk, and then reads them back with the checklist's address grep. It refuses while a session or a
   TCP connection to port 22 from outside the tailnet is still open, because sshd logs the address
   again when one ends (a connection still in sshd's login grace time ends within two minutes: run it
   again).

From then on the bootstrap ends with `PASS bootstrap window closed`, and a run changes nothing. A later
run that finds an address in `auth.log` or the login records purges them again. The state file
(`/var/lib/onyourleft/bootstrap-window`) is not the only record of the window: if it is lost, a run
that finds sshd on the tailnet and no public 22 rule keeps the window closed.

### 3.2 If the sshd step fails

When the new sshd does not answer, the `FAIL sshd hardened` line ends in one of two ways
([#5069](https://github.com/openzigs/onyourleft/issues/5069)):

- **`the previous arrangement is back, and sshd answers`.** You can still log in. Prove it from a second
  terminal before you close the first, read `sudo journalctl -u ssh.service -n 50`, and run the bootstrap
  again. On a first run it also prints `SSH is not hardened`, because there is no earlier run's setting
  to keep: password login and the old key exchanges are as the image left them until a run passes this
  step. The run stops there, so it has not set up the firewall either. Scanners that keep public port 22 busy can be the whole reason, and then a later run can pass.
- **`the previous arrangement does not answer at every address`.** sshd is silent at one or more of the addresses it
  is set to listen on, so a new login may not work: a connection opens and is dropped at once, or is
  refused. **Keep your open session.** An old `ListenAddress` for an address the box no longer has gives
  the same line: `sudo sshd -T | grep -i listenaddress` lists them, and one that is wrong comes out of
  its file in `/etc/ssh`. The journal shows why; `Bind to port 22 ... Address already in use` and `Missing privilege
  separation directory: /run/sshd` mean an old sshd still holds the port.

A bootstrap from before #5069 could leave a stock Ubuntu 24.04 box that way with no warning but
`ssh.service did not restart`. With no session open, there are two ways back in:

1. **Restart the box from the provider's website.** sshd then starts alone, with the same configuration.
   Log in and run the bootstrap again.
2. **The provider's web console**, as the ops user with the break-glass password (section 3.1, step 2).
   Run the bootstrap again there: it ends the old sshd and starts the new one.

## 4. Run the checklist

`apps/instance/deploy/vps/check.sh` checks the box from both sides. Every line is `PASS` or `FAIL`, it
exits non-zero on any `FAIL`, and it prints no address, tailnet name, version or secret. A `FAIL` names
where to look (a file, a container), never what it found.

### 4.1 From outside the box

Run it on your own computer, **from a network with IPv6** (a scan from one without sees every IPv6
port as closed). Before the IPv6 scan it connects to the validating resolver's name over IPv6, and if
that fails both IPv6 scan lines are `FAIL ... no IPv6 route from here`, never `PASS`. It needs `dig`, `nc`, `curl`
and **OpenSSL 3.5 or later**, either first on `PATH` or named in `OYL_VPS_OPENSSL`. A Mac's own `openssl` is
LibreSSL and cannot offer the post-quantum group, so use Homebrew's `openssl@3`. Give it the box's addresses in
your shell for the run, never in a file you commit:

```bash
OYL_VPS_EXPECT_IPV4=<box address> OYL_VPS_EXPECT_IPV6=<box IPv6 address> \
  OYL_VPS_MAIL_DOMAIN=<mail subdomain> OYL_VPS_NO_MAIL_NAMES=<your domain> \
  bash apps/instance/deploy/vps/check.sh --outside <host>
```

`OYL_VPS_MAIL_DOMAIN` is the sending subdomain of section 5.5, or `none` while the instance sends no
mail; left unset, its line fails. `OYL_VPS_NO_MAIL_NAMES` lists, comma-separated, the names besides
`<host>` that send no mail (section 2.1), or `none` if there are none; left unset, its line fails too
([#3981](https://github.com/openzigs/onyourleft/issues/3981)). Leave `<your domain>` out of it if a
mailbox sends from it. Each name in either must be letters, digits, dots and hyphens, not starting
with `-`, `.`, `+` or `@`, or its line fails before `dig` is asked.

It checks that:

- the A and AAAA records name the box, and neither is in Cloudflare's ranges (the record is DNS only,
  never proxied: TLS ends on the box);
- a TCP scan over IPv4 and IPv6 finds port 22 closed and nothing but 80 and 443 answering;
- the CAA record pins your ACME account (`accounturi`) and the validation methods
  (`validationmethods`);
- a validating resolver sets the DNSSEC AD flag on the answer (`OYL_VPS_VALIDATING_RESOLVER`, default
  `one.one.one.one`);
- DMARC holds back mail forged from the host and from the names under its domain, and the host's SPF
  record is `v=spf1 -all` (section 2.1). A FAIL never prints a record, which may name an address;
- the domain's own DMARC record says `sp=reject`, the sending subdomain's DMARC record holds mail back
  with `adkim=s` and `aspf=r` (section 5.5), no `sp=` that lets the names below it through and no tag
  written twice, and each name in `OYL_VPS_NO_MAIL_NAMES` has the SPF record `v=spf1 -all`. No line
  names a name: a FAIL gives its place in the list. Under relaxed SPF alignment (`aspf=r`), **any name
  under your domain that sends mail is trusted with the instance's mail**: a mail whose bounce address
  is that name, and that passes its SPF, passes DMARC's SPF half for the mail subdomain. `check.sh`
  takes your domain to be `<host>`'s last two labels, as it reads no public suffix list. Under a
  two-label suffix (`box.example.co.uk`) that is the suffix, so the `sp=reject` line reads the suffix's
  DMARC record in place of your domain's: it fails if the suffix publishes none, and if the suffix
  publishes one of its own (some do), it passes or fails on that record whatever your domain's says.
  Under such a suffix, read your domain's record by hand, whether the line is red or green;
- once the stack runs (section 5): HTTP redirects to HTTPS, the certificate is issued by Let's Encrypt,
  HSTS is sent without `includeSubDomains` or `preload`, no `Alt-Svc` header offers HTTP/3, and
  `/metrics`, `/admin` and `/setup` answer 404. It needs `openssl` for the certificate;
- a TLS 1.3 handshake that offers **only** the hybrid post-quantum group `X25519MLKEM768` completes with
  that group (section 10). A box that offers classical key exchange alone refuses such a handshake, so
  this line cannot pass by accident. With no OpenSSL 3.5 or later to ask with, it fails and says so;
- `/.well-known/security.txt` is served as `text/plain` with a `Contact`, one `Expires` and a
  `Canonical` naming this host's file, and its `Expires` is **more than 30 days** and at most a year
  away (section 5.1). Once it has passed the instance answers 404 for the file and keeps running, so
  this line and its twin in `--inside` are the warning.

### 4.2 On the box

Log in over the tailnet and run:

```bash
sudo bash apps/instance/deploy/vps/check.sh --inside
```

It checks ufw (deny incoming, logging off, only the three rules, and each of them for IPv6 too with
`IPV6=yes`), sshd (no password or root login, hybrid post-quantum key exchange only (section 10),
listening on the tailnet only), that `sudo` asks the ops user (the one name in sshd's `AllowUsers`)
for a password whatever it runs (section 3.1, step 2) and that the same user is in neither the `docker`
nor the `lxd` group (section 2), Tailscale SSH off, that nothing listens publicly except 80 and 443,
unattended upgrades (all three origins, a run in the last two days), core dumps and swap off, Docker's
log driver, IPv6 and loopback default for published ports,
the per-source connection cap on 80 and 443 for both families (its rules whole and first in
`DOCKER-USER`, `FORWARD` still jumping to that chain with nothing before the jump but Tailscale's
`ts-forward`, its unit enabled, no rule in the chain logging, and both commands on the nft backend),
and that **no public address** is in `/var/log` (the binary login records included), the journal or
any container's logs. Once the stack runs (section 5) it also checks that Docker publishes only Caddy's
80/tcp and 443/tcp, that every running image is the one `compose.yaml` pins (and the instance image the
one `.env` names), that the secrets folder is owned by uid 1000 with mode 0600 files and is mounted on
the instance alone, that no container's environment holds a secret, and that the running instance's
`security.txt` `Expires` is more than 30 days away (section 5.1). Once alerting is set up (section 7)
it checks that no fail2ban, CrowdSec or request-capturing error tracker is installed or running, that SSH
logins and `sudo` push through PAM with the topic in a root-only file, that the daily check and host
metrics timers are on with the ping URL in a root-only file and the host's numbers fresh, and that
Alloy's secrets folder is uid 473 with mode 0400 files, mounted on Alloy alone, holding the instance's own
metrics token.
Once the off-box backup runs (section 8) it also checks that the newest complete restic snapshot is
under 7 hours old and the local snapshot it copied under 7 hours old too, that the restic image is the one
built at the deployed commit, that `secrets-restic/` is uid 1000 and 0700 with 0600 files and mounted by
restic alone, that the B2 key holds exactly four capabilities on one bucket, that the bucket's lifecycle
rule deletes a hidden file within 21 days, and that the `backup` and `restic` environments hold no
secret. The tailnet's own range, the box's own addresses, its gateway and resolvers, and
the time servers it asked (in the journal and `/var/log` only) are not a rider's, and are left out.

Expect the journal line to `FAIL` on the first real run: `tailscaled` writes the public endpoints of
tailnet peers (your own computer's address) to the journal as a matter of course. That is the gate
working, and the checklist has no exclusion for it on purpose. The answer is to make `tailscaled` write
less, not to skip its lines.

### 4.3 Evidence in a pull request

Quote the `PASS`/`FAIL` lines and how long the run took, and nothing else: no raw command output, no
addresses, no tailnet or machine names, no versions, no console screenshots. The checklist's output is
written to be safe to quote; anything you add by hand is not checked.

## 5. The compose stack

`apps/instance/deploy/vps/compose.yaml` runs five services: the deploy's `migrate` step, the `instance`,
a `backup` that snapshots locally, `caddy`, which ends TLS on the box with a Let's Encrypt
certificate, and `alloy`, which sends the box's metrics off it (section 7). There is no tunnel. **Only Caddy publishes a port**, and only TCP 80 and 443, on IPv4 and
IPv6. HTTP/3 is off, so nothing listens on UDP. Every image is a Docker Hardened Image: Caddy is pinned by
digest from the project's mirror, and the instance image is built on the box from an owner-signed tag.
The runtime image has no shell, so no service starts one.

### 5.1 Set it up

In `apps/instance/deploy/vps/` on the box:

1. Copy `instance.env.example` to `.env` and fill it in: the image you built, the public hostname
   (`OYL_VPS_HOSTNAME`), the contact address for `/legal`, a backup directory, and your Grafana Cloud
   stack's Prometheus push URL and user (section 7); the mail settings stay empty unless you turn email
   recovery on (section 5.5). **`.env` holds no secret.** The instance makes its secret key and metrics
   token itself, in `secrets/`, the first time it starts (ADR 0080 D-4).
2. **Set both `security.txt` settings in `.env`** (below): `OYL_INSTANCE_SECURITY_CONTACT` and
   `OYL_INSTANCE_SECURITY_EXPIRES`. Do it now, **before** section 7.3's `alerting.sh` turns the daily
   check on. The daily check passes only when every line of `check.sh --inside` does, and that
   checklist fails while either is unset, so a box without them sends that one failure every day and
   hides every other behind it.
3. Make the two folders the instance's user (uid 1000) writes:

   ```bash
   mkdir -p secrets <backup directory>
   sudo chown 1000:1000 secrets <backup directory>
   sudo chmod 700 secrets
   ```

4. Start it: `sudo docker compose up -d`. Caddy gets its certificate on the first request to the hostname.

**`security.txt`.** The instance serves `/.well-known/security.txt` (RFC 9116) from two settings in
`.env`: `OYL_INSTANCE_SECURITY_CONTACT`, where to report a vulnerability (an `https:` URL, such as your
repository's private vulnerability-reporting form, or a `mailto:` address), and
`OYL_INSTANCE_SECURITY_EXPIRES`, when the file expires (an RFC 3339 time within the next year, such as
`2027-06-01T00:00:00Z`). Its `Canonical` is `https://<host>/.well-known/security.txt`
([Operating](../operating-an-instance.md#securitytxt)). The hosted box sets both: `check.sh` fails
without them. The instance refuses to start with one alone, with an `Expires` more than a year ahead,
or with a contact it does not take, and `deploy.sh` refuses each of them first (section 6.2). ⚠️ Once an `Expires` has
passed, the file **answers 404** (the instance keeps running and logs one line naming the variable).
`check.sh --inside`, which the daily check runs, and `check.sh --outside` fail once 30 days or fewer
are left, and `deploy.sh` refuses to deploy with a date that close: set a later time in `.env`, then
start the instance again so it reads it: `sudo docker compose up -d instance` (`deploy.sh` keeps
`OYL_INSTANCE_IMAGE` in `.env` at the image that runs, section 6.2). Put the date in your calendar too.

The instance believes the `X-Forwarded-For` header only from Caddy's two fixed addresses. Caddy writes
that header itself and throws away any copy a client sent, so each rider keeps their own rate-limit
bucket on IPv4 and on IPv6. Registration is by invitation, rooms are private, and the room ceilings
are set in the compose file: 200 room sockets, 150 riders seated and 30 rooms running. A room's own
default capacity is 50 riders.

### 5.2 What Caddy does

- **No access log**, and Caddy's error log is thrown away. On every 5xx Caddy logs the whole request,
  including the client's address and headers, even with no access log configured. `smoke.sh` stops the
  instance, gets 5xx answers, and checks that Caddy's output holds neither the client's address nor a
  marker header.
- **No address in the lines it keeps** (#3815). When Caddy answers a certificate challenge it logs the
  peer, which is one of the certificate authority's validators, never a rider. The `remote`,
  `remote_addr`, `remote_ip` and `remote_port` fields are deleted from every line, so those lines keep
  their message and lose the address. `smoke.sh` issues no real certificate, so it never makes those
  lines: after the first issuance on the box, check that `sudo docker compose logs caddy` holds no
  address.
- **HSTS without `includeSubDomains` or `preload`**, so it binds this hostname only and can be taken back.
- **Let's Encrypt only**: no ZeroSSL fallback, which the CAA record would refuse anyway.
- **`/metrics`, `/admin` and `/setup` answer 404** on the public origin.
- **No admin API on the network.** Caddy's admin endpoint is a unix socket inside its own container,
  there so that a config change can be a reload rather than a restart. A restart drops every ride; a
  reload keeps the room sockets open (`stream_close_delay`). To reload:

  ```bash
  sudo docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile \
    --address unix//config/caddy/admin.sock
  ```

- Caddy's own metrics are on port 9180 inside the project's network, which nothing publishes.

### 5.3 The admin pages and the first-run setup

They are never on the public origin. The instance's admin listener is not published either: reach it
over SSH on the tailnet, forwarded to the instance's fixed address on the compose network
(`172.30.90.20` unless you changed the subnet), then open `http://localhost:8788/setup` on your own
computer, or for the admin pages the address that `operator admin-code` prints, which looks like
`http://oyl-abcd1234.localhost:8788/admin`. Each instance has its own. A browser
does not keep cookies apart by port, so the name is what keeps your sign-in from another program on your
computer, as long as that program does not know it. No page shows it to somebody who is not signed in. Use Chrome, and see
[the operator guide](../operating-an-instance.md#admin-pages-on-the-server-machine) for the other browsers
and for the way in again when your passkey was added at `localhost`.

```bash
ssh -L 8788:172.30.90.20:8788 <ops user>@<the box's tailnet name>
```

The listener closes a connection from Caddy's addresses unread, and believes no client-address header.
It also reads a connection only from the host's own end of the compose network (`172.30.90.1` and
`fd6f:796c:7670::1`, `OYL_INSTANCE_ADMIN_LOOPBACK_PEERS`), which is where the SSH forward arrives from,
so no other container on the network reaches `/setup` before the setup is done (#3815). If you change
the subnet, change the gateways and that variable with it, and deploy that change with the stack down
(section 6.2, "A tag that changes the compose network").

**What the Backups step shows here** ([#5117](https://github.com/openzigs/onyourleft/issues/5117)). The
instance's own backup stays on the box; restic makes the copy off it (section 8) and tells the instance
nothing. `compose.yaml` says so with `OYL_INSTANCE_OFFBOX_SEPARATE: 'on'`, so the step says that the last
backup was saved on this computer, and that any copy kept elsewhere is made separately and is not checked
there. That is what a working box shows: it is not a fault, and it is not proof that the off-box copy works
either. The *Finish* step, the admin pages' and the app's **Status** and **Backups** say the same. To check
the copy, run `sudo bash check.sh --inside` beside `compose.yaml` (section 4.2): the line `inside: the
newest complete restic snapshot, and the local snapshot it copies, are under 7 hours old` must start with
`PASS`. Until section 8 is done it is a `FAIL`, and the box has no copy elsewhere. An app older than this
change goes on saying "no off-box copy is set up"; update it.

### 5.4 Prove it: `smoke.sh`

`apps/instance/deploy/vps/smoke.sh` brings the same compose file and Caddyfile up under a project of its
own, with Caddy's own CA (`tls internal`) for `instance.example.org` in place of Let's Encrypt and no
published port. Its clients run in containers on the deploy's network with fixed addresses. It checks
the edge, the open-file limits, that a client-sent `X-Forwarded-For` is ignored, and that an IPv4 and an
IPv6 client land in separate rate-limit buckets (challenge and room join), both through the committed
upstream and over an IPv6 hop to the instance. It checks that a Caddy reload under two riders drops
neither socket, that an idle lobby socket stays open for three minutes, and that no client address
reaches the logs. Last comes the error-log test. It takes about six minutes and prints `PASS`/`FAIL`
lines only. `-g docker` runs it as you with the `docker` group for this one command, so its client
containers still run as your uid, as they do in development:

```bash
sudo -g docker bash apps/instance/deploy/vps/smoke.sh
```

Run it on the box before go/no-go **with the real stack down**, because it uses the same subnets, and
quote its `PASS` lines in the pull request.

### 5.5 Email recovery (optional)

Email recovery is off until you set the `OYL_INSTANCE_SMTP_*` lines of `.env` ([#3508](https://github.com/openzigs/onyourleft/issues/3508)). Off, every
email-recovery route answers `not_found` and nothing else changes. The instance speaks plain SMTP
over TLS to any provider, so changing provider is a change of settings alone.
[Operating, "Email recovery"](../operating-an-instance.md#email-recovery) says what the mailer does
and what it never logs. Read it first: whoever carries the mail can read the code in it.

The project's own instance uses **Resend**'s free tier (the owner's ruling of 2026-12-07: 3,000 mails a
month and 100 a day). Any provider with SMTP submission over TLS works the same way. Every value below
is yours: it goes in your DNS, the provider's console, `.env` or `secrets/`, and your password manager,
never in the repository, an issue or a pull request.

1. **The account**, hardened as section 1 says: a passkey or hardware key, no SMS. The provider keeps
   sent mail, body included (Resend: 30 days), so whoever signs in to the account can read a code
   while it still works. That puts the account in the sign-in trust path: guard it like the box.
   **Keep no full-access API key and no other team member in it** ([#3906](https://github.com/openzigs/onyourleft/issues/3906)):
   any such key, and anyone else signed in, can read those 30 days of sent mail, codes still live
   among them. Delete a full-access key the provider made for you at sign-up.
2. **A sending subdomain** of the instance's domain, used for nothing else (`<mail subdomain>`, such as
   `mail.<your domain>`). At your DNS provider, publish the records the provider's domain page lists
   for it, as it lists them: its SPF (or return-path) record and its DKIM key. Then add DMARC:

   ```text
   _dmarc.<mail subdomain>.  TXT  "v=DMARC1; p=quarantine; adkim=s; aspf=r; rua=mailto:<reports address>"
   ```

   `adkim=s`: the DKIM signature must be the mail subdomain's own. `aspf=r`: a provider's bounce domain
   is usually a name below the mail subdomain, which aligns only relaxed. Relaxed alignment trusts
   every name under your domain that sends mail with the instance's mail, so keep the names that may
   send few, and give every other one `v=spf1 -all` (section 2.1). Leave `sp=` out or set it to
   `reject` or `quarantine`; `check.sh` fails any other `sp=`, one with no readable value among them,
   and a tag written twice. Under RFC 7489 a name below the mail subdomain with no DMARC record of its
   own takes your domain's record, whose `sp=reject` (section 2.1) covers it; a receiver that walks up
   the tree of names (the DMARC revision, DMARCbis) reads this record's `sp=` for it instead, or its
   `p=` when `sp=` is left out. Once the reports have shown
   every mail passing for a few weeks, change `p=quarantine` to `p=reject`. This record covers the mail
   subdomain only; `<host>` and the rest of your domain are section 2.1's DMARC record.

   If `<reports address>` is on another domain than `<mail subdomain>` (`<reports domain>`), receivers
   send it no reports until that domain says it takes them (RFC 7489 section 7.1). Publish, at
   `<reports domain>`'s DNS:

   ```text
   <mail subdomain>._report._dmarc.<reports domain>.  TXT  "v=DMARC1"
   ```

   The whole set, written out for a domain `example.org` whose instance is `box.example.org` and
   whose mail goes from `mail.example.org`, with reports to a mailbox on `example.net`
   ([#3735](https://github.com/openzigs/onyourleft/issues/3735)). The provider's two records are
   placeholders: copy them from its domain page as they are.

   ```text
   ; Section 2.1: nothing sends as these names, and forged mail from any name below is refused.
   _dmarc.example.org.                     TXT  "v=DMARC1; p=reject; sp=reject"
   box.example.org.                        TXT  "v=spf1 -all"
   example.org.                            TXT  "v=spf1 -all"   ; only if no mailbox sends from it
   ; This step: the sending subdomain alone.
   <SPF or return-path name it lists>      TXT  "<the SPF record it lists>"
   <DKIM name it lists>                    TXT  "<the DKIM key it lists>"
   _dmarc.mail.example.org.                TXT  "v=DMARC1; p=quarantine; adkim=s; aspf=r; rua=mailto:dmarc@example.net"
   mail.example.org._report._dmarc.example.net.  TXT  "v=DMARC1"
   ```

   `check.sh --outside` reads the DMARC and `-all` records back (section 4.1) with
   `OYL_VPS_MAIL_DOMAIN` set to the sending subdomain and `OYL_VPS_NO_MAIL_NAMES` to the names that send
   no mail. Its `sp=reject` line is red until the domain's record says so; its mail line passes at
   `p=quarantine` and at `p=reject` alike.
3. **Click and open tracking off** on the sending domain, and read the setting back. Click tracking
   rewrites links through the provider's own domain. The mail has no link today, but a sign-in link
   added later must never leave the instance's origin. Open tracking adds a picture that tells the
   provider when a rider read it. To read it back, open the sending domain's page in the provider's
   console: both settings show off. At Resend tracking also needs a tracking subdomain of its own, so
   the domain's page names none, and your DNS holds no record the provider listed for tracking (a
   `CNAME` to its link domain). The first real mail (step 6) is the proof that holds whatever the console
   says.
4. **A sending-only key**, restricted to the sending domain: never an account-wide one. It is the SMTP
   password. Put it in `secrets/smtp-password` beside `compose.yaml`, typed or pasted from the
   password manager, then make it the instance's own (uid 1000, mode 0600):

   ```bash
   sudo tee apps/instance/deploy/vps/secrets/smtp-password > /dev/null
   sudo chown 1000:1000 apps/instance/deploy/vps/secrets/smtp-password
   sudo chmod 600 apps/instance/deploy/vps/secrets/smtp-password
   ```

   End it with Enter, then Ctrl-D.
5. **`.env`**: `OYL_INSTANCE_SMTP_HOST`, `OYL_INSTANCE_SMTP_TLS` (`implicit` or `starttls`, as the
   provider's SMTP page says), `OYL_INSTANCE_SMTP_USER` (the user name that page gives) and
   `OYL_INSTANCE_SMTP_FROM` (an address on `<mail subdomain>`). Leave `OYL_INSTANCE_SMTP_PORT` empty for
   465 or 587. Keep `OYL_INSTANCE_MAIL_DAILY_BUDGET` under the provider's daily limit: empty is 80,
   under Resend's 100, and 80 a day for a month is under its 3,000. Then apply it, in
   `apps/instance/deploy/vps/`, and read the box back. `compose.yaml` takes the image from
   `OYL_INSTANCE_IMAGE` in `.env`, which `deploy.sh` keeps at the image that runs (section 6.2). On a box
   whose last deploy was made before it did
   ([#5115](https://github.com/openzigs/onyourleft/issues/5115)), or whose last one printed `FAIL env`,
   first set it to the image `.deployed` names (`sed -n 's/^image=//p' .deployed`): an older image there
   recreates the instance on that image against a database the newer one has already migrated.

   ```bash
   sudo docker compose up -d --wait instance
   sudo bash check.sh --inside
   ```

   `--wait` returns only once the instance answers its health check, and fails if it does not. Do not
   deploy the deployed tag again for this ([#3906](https://github.com/openzigs/onyourleft/issues/3906)):
   with the instance already up it skips the rooms guard, and it prints `PASS` even while a bad mail
   setting has the instance restarting in a loop. ⚠️ **A mail setting the instance cannot use stops the
   whole instance, not mail alone.** The mail settings fail closed: a half-filled block (some
   `OYL_INSTANCE_SMTP_*` lines set and others empty), a value it does not take, or no
   `secrets/smtp-password` refuses to start, and that is a full outage until `.env` is fixed or the
   block emptied again. The restart also cuts off any ride in a room: wait for the rooms list to empty
   first.
6. **Read the first real mail.** Ask for a recovery code to an address of your own, and read the mail
   as it arrived: the code is there as typed text, nothing in the body is a link, the headers say SPF,
   DKIM and DMARC passed, and `oyl_mail_sent_total` rose by one. Then open its raw source (the mail
   client's "show original" or "view source") and check that **the provider changed nothing**
   ([#3735](https://github.com/openzigs/onyourleft/issues/3735)).

   **Decode the body first** ([#3981](https://github.com/openzigs/onyourleft/issues/3981)). The instance
   sends it base64-encoded, so the text, the code and any link are not readable in the raw source, and
   searching it for `http` proves nothing. Save the raw source as a file outside the clone
   (`mail.eml`), and print every part decoded, with its type:

   ```bash
   python3 -I -c '
   import email, sys
   with open(sys.argv[1], "rb") as handle:
       message = email.message_from_binary_file(handle)
   for part in message.walk():
       if not part.is_multipart():
           print("---", part.get_content_type(), part.get("Content-Transfer-Encoding"))
           print(part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace"))
   ' mail.eml
   ```

   Read the checks below against what it prints, then delete the file: it holds your address and the
   code. Check that:

   - it is one `text/plain` part, as the instance sends it, with no `text/html` part the provider
     added;
   - the subject and the text read as `apps/instance/src/auth/recovery-mail.ts` writes them, word for
     word, and the code in it is whole, unwrapped and unchanged. A confirmation mail proves the last
     at no cost: confirm a recovery address of your own in the app, type the mailed code in, and see
     the address confirmed;
   - nothing in the decoded parts is a rewritten link or a tracking picture: no `http`, no `href`, no
     `<img`, and no name of the provider's own link domain.

   Record `PASS` or `FAIL` for each. A `FAIL` on the last means tracking is on whatever step 3 read:
   turn it off and send again before any rider's mail.
7. **Usernames, before the first rider is invited.** Once a real mail has come through, set
   `OYL_INSTANCE_USERNAMES=required` in `.env` and apply it as step 5 does: the hosted sign-up asks
   every new rider for a username, an address, 18+ and the health-data consent, and this box registers
   by invitation only, so no stranger can ask whether a name is taken
   ([Operating, "Usernames"](../operating-an-instance.md#email-recovery)). The instance refuses to
   start with `required` and no mail. ⚠️ **Do it before you send any rider an invitation**
   ([#3942](https://github.com/openzigs/onyourleft/issues/3942)): a rider who registers while it is
   unset gives no health-data consent and has no consent date, and nothing yet holds their sync back
   for one ([#3910](https://github.com/openzigs/onyourleft/issues/3910)). Section 8.5's two drill
   athletes enroll with `required` on, as any rider does, so there is no need to enroll them first
   ([#3951](https://github.com/openzigs/onyourleft/issues/3951)).
8. **Mail links stay off until the App Link is verified**
   ([#3909](https://github.com/openzigs/onyourleft/issues/3909), [#3918](https://github.com/openzigs/onyourleft/issues/3918)).
   Leave `OYL_INSTANCE_TLS_ENDS_ON_BOX` unset on this box until #3909 lands. With it on, a mail says
   "open this link, which opens the app with the code", and until the link is verified as an Android
   App Link that is not true (ADR 0105 D-2.3's condition). `compose.yaml` does not pass the setting to
   the instance, and `check.sh --inside` fails if any instance container has it on, a one-off
   `docker compose run instance` among them.
9. **The processing agreement and the trust path.** Accept the provider's data processing agreement,
   and record for the privacy policy ([#3515](https://github.com/openzigs/onyourleft/issues/3515)),
   each with its date and never the agreement's text: that the agreement was accepted; that the
   provider keeps sent mail, body included, and for how long (Resend: 30 days), which puts its account
   in the sign-in trust path; and that the account signs in with a passkey or hardware key and has no
   SMS fallback (step 1). Facts and dates only: no account, address or key ID.

⚠️ **Never route the instance's mail through your DNS provider's or your edge's own mail service**
(Cloudflare Email Routing among them), even where its DNS records are DNS only. A company that both
carries the mail and answers for the instance's name can read the code and put itself between the
rider and the box. The DMARC aggregate reports (`rua`) carry no mail and no code, only counts and the
addresses of the servers that sent as your names, so that reason does not reach them: send them to
any mailbox you read.

**The daily send budget** ([#3735](https://github.com/openzigs/onyourleft/issues/3735)).
`OYL_INSTANCE_MAIL_DAILY_BUDGET` (80 unless set) is how many mails the instance sends in a UTC day,
every kind counted, kept in the database so a restart does not reset it. Its shares keep a part of it
for recovery codes and a part for notices
([Operating, "Email recovery"](../operating-an-instance.md#email-recovery)). It sits **under the
provider's daily cap**, never at it (80 under Resend's 100, and 80 a day for a month is under its
3,000), because only the instance's own budget knows those shares. Over the instance's budget a send
is refused before any connection: confirmations stop first, a recovery code still goes, and a notice
the budget refuses is kept owed and sent later. Over the provider's cap the provider refuses every
mail alike, a rider's recovery code among them, and the instance logs it as `failed` and keeps
nothing owed. The gap also covers what the instance cannot see: the provider's day may not be a UTC
day, and a test you send from the provider's console, or any other mail through the same account,
counts there and not here. Changing the budget is the owner's decision; never
raise it to the provider's cap to clear an alert.

**What a refusal alert means.** The rule `oyl-mail-budget-refused` (section 7.2) fires when
`oyl_mail_budget_refused_total` rose in the last 15 minutes: the day's count reached a share and a
mail was refused without being sent. Confirmations stop first (52 of 80), so the first refusal of a
day is nearly always a confirmation. The rider who asked for it was answered `rate_limited`; a refused
recovery code is answered as an unknown address is, so its rider sees nothing but a mail that never
comes. Then:

1. Over the tailnet, read the instance's `mail` log lines for the day (they hold no address and no
   code): how many `sent`, and which `refused` codes. `budget` alone, spread across the day, is real
   use. `athlete-cap` beside it, or `oyl_mail_recovery_capped_total` rising, is somebody asking for
   recovery mail to other riders' addresses or usernames to spend the recovery codes' share.
2. Either way it stops at 00:00 UTC on its own, and the shares mean recovery codes and notices are
   the last to be refused. Notices refused now go out within the first hour of the next UTC day.
3. If it is use, tell the owner: a higher budget is their call, and only while it stays under the
   provider's cap. If it is abuse, record it for #3514 as counts and times only, never an address or a
   username, and tell any rider who is locked out today to
   use their recovery codes on paper.
4. The rule also fires on no data, when the metric stops arriving: read that as the instance or Alloy
   being down (the other alerts say which), not as a spent budget.

**Before the beta grows past its first invites**, [#3514](https://github.com/openzigs/onyourleft/issues/3514)'s
per-address and per-account limits that survive a restart must land. The budget is one count for the
whole instance. What stands between a stranger and it today is the per-client-address hourly limit
and the per-account caps: three new addresses a day, and three recovery codes a day once the day's
count is past half the recovery share (36 of 80). **Both are kept in memory and reset with every
restart**, the per-account caps as well as the hourly limit: only the budget itself survives one.
The recovery route needs no sign-in, so a stranger who knows riders' addresses or usernames can spend
36 recovery codes three per rider: with fewer than about a dozen riders that never reaches the
recovery share's 72, and past a dozen it does, every day, and then no rider can be mailed a code. The
invite-only first beta stays under that line; growing past it waits for #3514.

### 5.6 The hosted AI allowance

Hosted AI on the operator's key is metered here (ADR 0105 D-6.4,
[#3513](https://github.com/openzigs/onyourleft/issues/3513)). `compose.yaml` fixes the owner's figures:
a ceiling of **$20 a month in total**, hosting plus model (`OYL_INSTANCE_AI_SPEND_CEILING`), **3 free
write-ups** given once to a new account, and **30 write-ups a month** for a rider holding the paid
entitlement, which nobody does while checkout is closed. Re-plans on the operator's key are off: their
quota is unset, and on a metered instance unset is zero. Changing any of these is an owner ruling, not
a configuration change.

In `.env` you set three figures:

- `OYL_INSTANCE_HOSTING_BILL`: the month's hosting bill in dollars (the box, backups and mail). Hosted
  AI may spend what is left of the ceiling after it.
- `OYL_INSTANCE_AI_INPUT_PRICE` and `OYL_INSTANCE_AI_OUTPUT_PRICE`: your provider's prices in dollars a
  million tokens. **Until both are set, every job on the operator's key is refused**, because its worst
  case cannot be priced. A price of `0` stops the instance starting, because it would let the ceiling
  admit everything.

A job is admitted only if its worst case fits: its token wall (40,000 for a write-up) with every
token at the higher of the two prices. It is reserved against the month and the rider's quota in one
transaction, and settled to what the job reported when it ends, or to an estimate where a call was
sent and gave no figure (#5167; "What is estimated" in
[`operating-an-instance.md`](../operating-an-instance.md)). **Set a monthly spending limit at the
model service too**, beside this ceiling. The provider's prepaid balance stays the hard cap. The
instance's `/metrics` carries the month's figures (`oyl_hosted_ai_*`, section 7.2), with no rider in
them.

**Share mode** ([#3512](https://github.com/openzigs/onyourleft/issues/3512)) is **for the project's
hosted instance only** (ADR 0105 D-6.7). **If you are self-hosting, leave `OYL_INSTANCE_HOSTED`
and `OYL_INSTANCE_SHARED_MODEL` empty**: with the declaration empty, `OYL_INSTANCE_SHARED_MODEL=on`
stops the instance starting. On the project's own box, `.env` sets `OYL_INSTANCE_HOSTED=true`. The
operator's key, set with `operator model-key set`, may then serve other riders once
`OYL_INSTANCE_SHARED_MODEL=on` is set, after the provider is picked and both prices are set. Each
rider's write-up then runs on it only under their own consent naming its service, masked, and within
the allowance. Setting the key at another origin, or clearing it, withdraws the consent to the old
one of every rider who has no key of their own, and deletes their masking list. Setting the key at an
origin for the first time withdraws, the same way, every consent to that origin of every rider who has
no key of their own, except yours: those were given while no shared key was on offer there.

Setting the key again at the same origin for another athlete, after the owner key changed, withdraws
the former holder's consent unless they hold a key of their own. Each start with Share mode on
withdraws every consent to the key's origin of a rider who has no key of their own, except yours,
that was not given to the shared key, with their masking list (#3991). So Share mode can be turned on
over a key that is already set: no consent recorded while Share mode was off is used for the shared
key, and you need not clear and set the key again. A rider who agreed to the shared key and then
stores a key of their own loses that consent, and is asked again under the words for a key of their
own (#4032).

No re-plan goes on the shared key, or to any hosted service: `compose.yaml` sets
`OYL_INSTANCE_REFUSE_HOSTED_REPLANS: 'on'` as a literal (#3992), which refuses every re-plan that
names a hosted service, on any key, before a setting, consent or key is read, as the privacy pages
say. That is the hold; an unset `OYL_INSTANCE_AI_REPLANS_PER_MONTH` (zero re-plans on the operator's
key) is a second one. Keep both until the shared key's consent covers re-plans, which today names
write-ups, the AI pacer and the AI bots; turning the first off needs those pages changed in the same
step.

`OYL_INSTANCE_SHARED_MODEL_REQUEST` ([#4002](https://github.com/openzigs/onyourleft/issues/4002)) adds
your model service's own `provider` and `reasoning` fields to every request on the shared key, as one JSON
object in single quotes in `.env`. A value it does not accept stops the instance starting.
[`operating-an-instance.md`](../operating-an-instance.md) gives its shape and says what happens when
the key has no credit left: a `hosted-ai-no-credit` line, `oyl_hosted_ai_no_credit_total`, and that
kind of call paused for five minutes. The rule `oyl-ai-no-credit` alerts you (section 7.2): add credit
at the model service, and it starts again by itself.

`OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH` ([#4004](https://github.com/openzigs/onyourleft/issues/4004))
gives each rider that many minutes a month of the AI pacer and AI bots on the shared key; a minute
with any of their calls counts once. Leave it empty, so that neither runs on the key, until the owner
has set the figure from #4004's measurement of the cost per riding hour. A rider is offered them only
once their consent to the shared key's service is recorded, and asked again for each at the ride's
own switch; when the minutes are used, or the ceiling is reached, the ride carries on with the app's
own pacer and bots.

`compose.yaml` holds each rider to **2 GB of storage**, `OYL_INSTANCE_STORAGE_PER_RIDER_MB: '2000'`
as a literal ([#4318](https://github.com/openzigs/onyourleft/issues/4318), ADR 0105 D-3.3): an
upload that would pass it is refused `storage_limit_reached` and nothing the rider holds, here or on
their device, is touched. `OYL_INSTANCE_RIDES_PER_MONTH` and `OYL_INSTANCE_ROOMS_PER_DAY` are built
and not set, so neither limits anybody until ADR 0105 Q5 gives their figures; each is then one line
in `compose.yaml` (`docs/operating-an-instance.md` says what each counts).

## 6. Deploy a signed tag: `deploy.sh`

`apps/instance/deploy/vps/deploy.sh` is the only way a new build reaches the box. You run it on the box,
over the tailnet. No workflow runs it and no workflow holds anything it needs. It builds **only a tag
signed by the release key** whose fingerprint is committed in
`apps/instance/deploy/vps/release-key-fingerprint.txt`, and no flag, variable or fallback skips that
check.

`deploy.test.sh` checks that no workflow names the deploy scripts, an SSH key, a tailnet key or a
provider token. That check is a list of names, so a workflow that reached the box some other way would
pass it ([#3867](https://github.com/openzigs/onyourleft/issues/3867)). What keeps workflows off the
box is that **the box holds no credential a workflow could use, and no workflow holds one for the
box**: no deploy key, no SSH or tailnet key in a secret, no self-hosted runner, no webhook, and no
image or artefact a workflow builds that the box then pulls. The box does pull images a workflow
writes: Caddy, Alloy and the build's base images come from the project's registry mirror, which
`mirror-base-image.yml` fills. The control for those is that every one of them is pinned by digest
in the signed tree (`compose.yaml` and the `Dockerfile`), and the base image is verified before the
build, so a mirror that served anything else would not match. Keep it that way; the name list only
catches the obvious mistake.

**Hosted deploys have their own tag series: `hosted-v<major>.<minor>.<patch>`**, for example
`hosted-v0.10.0`, with an optional `-suffix`, no leading zeros and at most 128 characters. `v*` tags
are the product releases: the app, and the instance image self-hosters run. A `v*` tag starts
`release.yml` and `instance-image.yml`; a `hosted-v*` tag starts no workflow. `deploy.sh` refuses
every `v*` tag, even one signed by the release key, so a product release is never deployed to the box
by mistake, and a server fix that cannot wait needs no app version.

### 6.1 Once: the release key

1. Make an OpenPGP signing key on your own computer, never on the box. The private key stays there and
   in your backups. It never goes into the repository and never onto the box.
2. Commit its **full fingerprint**, and only that, in `release-key-fingerprint.txt`, in a pull request.
   Until that line is a real fingerprint, `deploy.sh` refuses every tag.
3. Import the **public** key into the keyring of the user who deploys on the box
   (`gpg --import <public key file>`), and check that `gpg --fingerprint` shows the fingerprint you
   committed. You do not need to set any trust: `deploy.sh` compares the fingerprint itself.
4. Install what the deploy's image checks need: `trivy`, `jq`, `cosign` and `regctl`, in
   `/usr/local/bin` or another directory on sudo's `secure_path`, and `python3` and `zstd`, which
   Ubuntu's packages put on that path. `bootstrap.sh` installs none of them: install `python3` and
   `zstd` yourself (`sudo apt-get install python3 zstd`), as the deploy stops at its preflight
   without them. `deploy.sh` runs under `sudo` (section 6.2), which replaces your `PATH` with that
   one, so a tool in your own `~/bin` is not found.

   What each is for. They run only during a deploy (and restic's image build, section 8.3), and none of
   them needs an account of its own:

   | Tool | What it does in a deploy |
   | --- | --- |
   | `trivy` | Scans the images for known security holes (CVEs). The deploy stops on one the gate does not allow. |
   | `cosign` | Checks the signature on the image the server runs on (and, for restic, on the compiler image too) and on its security documents, against Docker's public key committed in this repository. |
   | `regctl` | Lists and fetches those security documents from the image registry, for `cosign` and `trivy` to use. |
   | `jq`, `python3`, `zstd` | Read the JSON the others print, and look inside the built image's layers. |

   Take `trivy`, `cosign` and `regctl` from their projects' own GitHub releases, at the versions
   `.github/workflows/scan-instance-image.yml` installs, and check each file against the SHA-256 in that
   workflow before you install it: those are the versions this repository's own scan runs with.

Sign each release on your own computer with `git tag -s hosted-v<version> <commit on main>` and push
the tag, or let `oyl-release` do both and the deploy (section 6.4).

**Before the first deploy, check the clone against a commit you name**
([#3867](https://github.com/openzigs/onyourleft/issues/3867)). Until a verified tag has been checked
out, the trust anchor (`release-key-fingerprint.txt`) and `deploy.sh` itself are whatever the clone
brought: a clone whose origin served something other than the project's `main` could pin another key
and accept a tag signed by it. The steps below check the clone against a commit you name, for that
case. Their options switch off the clone's own hooks, file monitor and pager, and nothing else. Git still
reads the clone's configuration, and a `filter` set there runs its program on a checkout or a status, and an
`uploadpack` on a fetch. So run the checks in section 6.3, step 2 first (no replace refs, no graft file,
nothing in its configuration that runs a program, only `.sample` hooks), which look for those, and stop if
any fails. Its comparison with a signed tag has nothing to compare
yet, because this clone is on no tag. If anybody else may have changed the clone, do not check it here:
replace it with a fresh clone of your first signed tag, as that step says. Then,
once, before the first `deploy.sh`: on your own computer, from your own clone, note the full commit id
of the commit you will tag (`git rev-parse <commit>`). On the box, in the clone, with nothing changed
in it:

```bash
git --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null fetch origin main
git --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null fsck --no-dangling   # names no bad object
git --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null checkout --detach <that commit id>
git --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null status --porcelain --untracked-files=no --ignore-submodules=dirty   # prints nothing
cat apps/instance/deploy/vps/release-key-fingerprint.txt
```

`git fsck` must exit 0 (git does not hash-check an object it checks out, so an altered one would
otherwise check out without an error), the checkout must succeed, the status must print nothing, and
the fingerprint must be your release key's, as `gpg --fingerprint` shows it on your own computer. Then deploy the tag on that commit, or a
later one. From then on `deploy.sh` reads the anchor from the copy the last verified tag brought.

`deploy.sh` reads the fingerprint from the copy that is running, which is the copy the last verified tag
checked out. So a new fingerprint takes effect only after a tag signed by the **old** key has brought it
to the box. After that, `--rollback` to the tag before refuses: section 6.3 says how to go back by
hand.

### 6.2 Deploy

**Deploy when the rooms list is empty.** A deploy restarts the instance. A rider in a group ride sees
the room close, and the ride carries on if the rider is back within the 60-second rejoin window. **A
race does not resume**, so everyone in it loses that race. `deploy.sh` reads how many rooms are running
from the instance's metrics before it stops anything. If any room is running, it stops and prints the
counts. `--interrupt-rides` is the only way past that, for a security fix that cannot wait.

```bash
sudo -g docker bash apps/instance/deploy/vps/deploy.sh hosted-v<major>.<minor>.<patch>
```

You are not in the `docker` group (section 2), so `-g docker` gives this one command that group, as
for `smoke.sh`. It still runs as you, so the clone and your gpg keyring are yours, and sudo asks for your
password. Run without it, `deploy.sh` stops at once with `FAIL preflight -- Docker cannot be reached`.
It also stops, before it calls Docker, when `.env` gives no value for a variable `compose.yaml`
requires, and names each one (never a value). A `.env` from before alerting, without the two
`OYL_ALLOY_REMOTE_WRITE_*` values, is the usual case: `instance.env.example` says what each is. Once
Docker answers, it asks Docker Compose itself to read `compose.yaml` with `.env` (`docker compose
config -q`), which decides: Compose's own message is never printed, since it may quote a line of
`.env`, only the name of a required variable it says has no value. It checks `.env` both ways again
against the tag's `compose.yaml` once it has checked the tag out, so a tag that adds a required value
is refused before anything is built. A deploy (not a rollback) also stops at once, before the lock,
on a `security.txt` setting the instance would refuse at start: one of the two set without the other,
a contact that is not an `https:` URL or a `mailto:` address, or an `OYL_INSTANCE_SECURITY_EXPIRES`
that is not a real RFC 3339 time (a month 13 or an hour 25 is refused) or is more than a year ahead.
It stops too when that `Expires` has passed or is 30 days away or less: renew it as section 5.1 says,
then deploy again. Each says `nothing was changed`, names the setting and whether its value came from
`.env` or the environment, and never prints the value. A rollback does not ask, so it never waits on
a renewal.

**The clone's own git configuration runs nothing** ([#3898](https://github.com/openzigs/onyourleft/issues/3898)).
`deploy.sh` reads no system or global git configuration, and it overrides the settings in the clone's
`.git/config` that would run a program. The signature verifier is the `gpg` on `PATH`, whatever
`gpg.program` says. No hook and no fsmonitor runs, and no credential helper, askpass program or ssh
command from the clone's config (`GIT_SSH_COMMAND` and `GIT_ASKPASS` in your own shell still apply).
There is no transport but https, ssh and a local path: `GIT_ALLOW_PROTOCOL=https:ssh:file` replaces
every `protocol.` setting, and any `GIT_ALLOW_PROTOCOL` of your own. No pager runs either, even from a
terminal (`GIT_PAGER=cat` beats a `pager.<command>` setting). Git reads no commit-graph file, which an
edit could make an off-main commit read as on main, and no sparse-checkout file, which could leave a
file the build reads out of the checkout. A nested repository's own configuration is not read at the
status check before the checkout, and the checkout stops if the index marks any tracked file
skip-worktree or assume-unchanged, either of which hides an edit from that check. Without the pinned verifier, a `gpg.program` that reported every
signature good would have passed a tag signed by any key. A filter, an include, a remote's
upload-pack or receive-pack program, `core.alternateRefsCommand`, `gc.recentObjectsHook` or an `alias.`
(an `alias.remote-file` or `alias.remote-ssh` runs for a `file::` or `ssh::` remote) cannot be
overridden, and a `protocol.` setting would only be ignored, so the preflight stops before the lock on
any of them, in `.git/config` or in the
worktree's `config.worktree`, with `nothing was changed`. Do the checks of section 6.3, step 2 first: they
read the clone's own files before any git runs there. Then `git --no-pager config --list --show-origin`
shows what to remove and which file it is in.

Before it fetches the tag, it checks the way back `.deployed` records, which is the image, tag and commit
running now. A deploy that did not come up would roll back to these. The image must be the one built from
the commit, the tag must point at the commit, and the commit must be on `main`. A bad `.deployed`
stops the deploy there, in seconds, with a `FAIL way back` line and `nothing was changed`. There is no
signature check here, so a deploy after a release-key change is not stopped.

In order, with one `PASS` or `FAIL` line each, stopping at the first `FAIL`:

1. It refuses a `v*` tag and any other name that is not a hosted deploy tag. It fetches the tag and
   `main`, and refuses a lightweight tag, an unsigned tag, a tag signed by any key but the pinned one,
   and a tag whose commit is not on `main`. **A deploy only goes forward**
   ([#3867](https://github.com/openzigs/onyourleft/issues/3867)). Once a tag is running, the next
   tag's commit must be ahead of the one running (a descendant of it). It refuses, with
   `FAIL tag -- its commit is not ahead of the one running`, a commit that is older (an ancestor of
   the one running), a commit on another branch that is neither behind nor ahead of it (a commit of a
   pull request branch merged into `main` is one), and a comparison git cannot make. The tag already
   running is not refused: deploying it again finishes that deploy (below). The first deploy has
   nothing to compare. `--rollback` (section 6.3) is the way back to the version before; to run older
   code than that, revert it on `main` and sign a new tag.

   This check does not tell a tag object from another one under the same name. If you delete a tag
   and sign a new one under the same name, anyone who can push to origin could put the old tag object
   back, and it passes every other check. This check refuses it only when its commit is behind the
   one running or beside it; at the running commit or ahead of it, nothing on the box tells it from
   the tag that replaced it. So: **never sign a pushed hosted tag name again; sign the next version.**
2. It checks the tagged commit out, so the compose file and the Caddyfile are the tag's. The clone must
   have no changes to tracked files. git does not hash-check the objects it checks out, so an object
   altered in `.git/objects` would check out without an error. So `deploy.sh` then hashes every tracked
   file on disk again and checks that the result is the signed commit's tree
   ([#3921](https://github.com/openzigs/onyourleft/issues/3921)). An altered object stops the deploy
   with `FAIL checkout -- the files checked out are not the signed commit's tree` (an altered root
   tree, before the checkout, with `FAIL checkout -- the signed commit's tree cannot be read`).
   `git fsck` names the object; clone the repository again.

   That hashing converts a file as `git add` does, and so does the check for changes: a file in
   another encoding, or with other line ends, that an attribute or `core.autocrlf` converts to the
   signed bytes reads as unchanged to both. So `deploy.sh` also hashes every file again exactly as it
   is on disk, with no conversion, and compares each with the signed one, byte for byte
   ([#3961](https://github.com/openzigs/onyourleft/issues/3961)). A file that differs stops the deploy
   with `FAIL checkout -- a file checked out is not the signed commit's bytes`. This holds for the
   tree's own `.gitattributes` too: a signed tag whose `.gitattributes` really converts a file (a
   `text`, `eol`, `ident` or `working-tree-encoding` that changes its bytes at checkout) is refused
   on every deploy, by design. Remove the attribute, and sign and deploy a new tag. Before the checkout
   it also refuses attributes from outside the tree: a `.git/info/attributes` that is not empty, a
   `core.attributesFile` or `attr.tree` setting in the clone's config, or a `.gitattributes` git does
   not track in a directory the tag has (one under an ignored folder the tag does not have, such as
   `node_modules/`, applies to no file it checks out, and is not refused). It reads no user-level or
   system attributes file and ignores `GIT_ATTR_SOURCE`
   ([#3963](https://github.com/openzigs/onyourleft/issues/3963)). It pins
   `core.autocrlf` false, and `core.fileMode` and `core.symlinks` true, whatever the clone's config
   says. From here until the new image is up, a `FAIL` checks the commit
   that is running out again (the one `.deployed` records; with none, where the clone was), so a
   refused deploy leaves the clone as it found it.
3. It builds from the signed commit, not from the clone
   ([#3963](https://github.com/openzigs/onyourleft/issues/3963)). It writes the commit's tree with
   `git archive` into a new, empty directory and hashes every file in it again, as it did the
   checkout, so the build context is the signed tree and nothing else. A file git does not track in
   the clone, ignored or not, is never in it, so nothing needs removing first. A difference stops the
   deploy with `FAIL build context -- the files git archive wrote are not the signed commit's tree`:
   an altered object (clone the repository again), or an `export-ignore` or `export-subst` attribute
   in the tag's `.gitattributes`, which changes what `git archive` writes. The build always uses
   BuildKit, whatever `DOCKER_BUILDKIT` says, because the legacy builder ignores
   `apps/instance/Dockerfile.dockerignore`. It
   verifies the Docker Hardened Image the instance is built on and builds the image. It **does not
   start an image with an env file, a secret, or a setuid, setgid or capability file in any layer**
   ([#4159](https://github.com/openzigs/onyourleft/issues/4159)): the project's VEX statement for
   libc6 rests on the last of those, and CI checks only the image it builds. It **does not start an
   image whose CVE scan fails** either.
4. It checks the rooms, takes a pre-deploy snapshot, and starts the new image, with `migrate` first.
   The snapshot's name, as the backup reports it, must be a snapshot's name, or it stops there. With
   nothing recorded in `.deployed` but an instance running, that instance came from no tag, and it is the
   way back only while the box has never recorded a tag. If the new image does not answer `/ready`, it rolls back by itself. On a first deploy,
   with no previous image to go back to, it stops the new image instead. The room counts and the snapshot
   use the compose file of the commit that is running, not the new tag's. The snapshot is taken
   whenever `.deployed` records an image, even when nothing is running (an instance you stopped by
   hand still has data the migration moves on). If `docker compose ps` fails and no image is
   recorded, there is nothing to take the snapshot with, and the deploy is refused even with
   `--interrupt-rides`. The pre-deploy folder keeps the last three, and each lives **21 days** at most
   (section 8, "How long a pre-deploy snapshot lives").
5. It starts the backup service and Caddy, and **reloads** Caddy's config. A reload keeps every open
   socket, so a Caddyfile change never needs a restart. Then it starts Alloy (section 7.1), which
   brings up a new Alloy image or one that was stopped. When `alloy/` differs between the tag that was
   running and this one, Alloy is **recreated**, so it reads the new config: Compose does not see a
   change inside a folder it mounts. It does not send Alloy a `SIGHUP`, because `docker kill -s` marks
   a container as stopped by hand, and Docker would then leave it stopped after the next reboot. Until
   `secrets-alloy/` exists (section 7.3), Alloy is not started, and its `PASS` line says so.
6. It records the tag, the image and the previous image in `.deployed`, which git ignores.

Two more things are done as soon as an image is up and recorded, by a deploy, by the same tag again and
by a rollback ([#5115](https://github.com/openzigs/onyourleft/issues/5115)). A `FAIL` in either does not
stop the rest: **the release stays up**, step 5 still runs, and the run ends with a non-zero exit and
`FAIL deploy -- the release is up and stays up`, or, when it was a rollback (`--rollback`, or a deploy that
rolled back by itself), `FAIL rollback -- the release is up and stays up`. Fix what the line above it
names, then deploy the running tag again. After a rollback to an image that came from no tag (section
6.3) there is no tag to deploy again, so check it by hand instead: `OYL_INSTANCE_IMAGE` in `.env` is the
image `.deployed` names, and where section 8.3's timers are installed,
`sudo bash /usr/local/sbin/onyourleft-restic-guard` prints nothing.

- **`.env` names the image that runs.** `deploy.sh` sets `OYL_INSTANCE_IMAGE` there, so a
  `docker compose up` typed by hand never starts an older image, and `check.sh --inside` compares the
  running images with the right one. The file is replaced whole, with its owner, its mode and every other
  line kept. (An `.env` that is root's, as `restic.sh build` used to leave it, becomes yours, as the clone
  is.) An `.env` that is a symbolic link is not replaced: that is a `FAIL env`, and `restic.sh build` refuses
  one before it builds.
- **The backup timers' guard is asked**, where section 8.3's timers are installed. That guard refuses to
  run the clone as root when another group can write to what it reads, and under `sudo -g docker` the files
  a checkout writes belong to the `docker` group. So `deploy.sh` never gives a group write to a file it
  makes, whatever your umask, and takes the `docker` group's write away where an earlier deploy left it. If
  the guard would still refuse, `FAIL backup timers` names the file now, rather than a missed ping hours
  later.
- **`FAIL clone` means someone else can write to what root reads in the clone**: others, or a group that is
  neither the clone's own nor the one the deploy ran with. No deploy leaves that, so it is not put right
  for you, with or without the timers. **First decide whether somebody else may still be using the box**: a
  login push you did not cause, or a process, a user or a file you cannot explain. If so, check no file
  there: they can change one after you read it, and the tools you read it with. Log out, and follow
  [the runbook](vps-runbooks.md#2-incident-the-box-may-be-compromised), which copies the disk and then cuts
  the box off or powers it off before anything is read. Otherwise go on. **If it names `.git` or the
  clone's folder**, what git answers there
  may have been changed too, so before anything else do the first check of section 6.3, step 2, which reads
  git's own files without git for anything that would make it run a program, then runs git and compares the
  files with the released ones. If it finds anything,
  the files in this clone may not be yours: run no more git there, deploy nothing from it, and treat the box
  as compromised ([Runbooks](vps-runbooks.md#2-incident-the-box-may-be-compromised)).
  **Then check the content of each file it names**, `.env` by eye and the rest with these two, in the clone.
  For a folder, look for files in it you did not put there. Only then take the write away, with
  `chmod go-w <path>`.

  ```bash
  git --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null status --ignore-submodules=dirty
  git --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null diff --ignore-submodules=dirty --no-ext-diff --no-textconv
  ```

The `deploy.sh` that runs is the one the *last* deploy brought. So the first deploy of a tag that carries
this change still runs without it: **deploy that same tag once more** (`oyl-release --deploy <version>`),
which rebuilds nothing, and both are put right.

A tag whose commit `.deployed` already records as deployed is not built again, and `.deployed` stays
as it was, so `--rollback` still goes back to the version before. `.deployed` is written before step 5,
so a deploy whose last steps failed (Caddy did not reload, say) is recorded but not finished. Running
the same tag again finishes it: `deploy.sh` checks the recorded commit out (a recorded image that is
not the one built from it is refused as the way back, before the fetch), starts the recorded image only if it does not answer `/ready`, and
then only after the same rooms check as step 4, starts the backup service and Caddy, reloads Caddy's config and
starts Alloy. It
prints `PASS deploy -- that tag is already deployed: nothing rebuilt, and the steps after the record run
again` only when every one of those passed, and a `FAIL` line otherwise. On a stack that is already up,
with nothing in `.env` changed, none of them restarts anything. Running a deploy again after a dropped connection, or after a failed
last step, is therefore safe.

**A tag that changes the compose network is a one-time full restart**
([#4278](https://github.com/openzigs/onyourleft/issues/4278)). Compose labels the network it made with
a hash of the `networks:` block, and when a tag's `compose.yaml` changes that block (a subnet, a
gateway, `enable_ipv6`) it must remove the network and make it again, which means every container on
it, Caddy too. Step 4 starts only the instance, while Caddy, the backup service and Alloy are still on
the old network. With a recent Compose the network then cannot be removed: the instance is stopped,
step 4 fails with `FAIL ready`, and the deploy rolls back. Where `.deployed` records a previous commit,
the rollback checks that commit out first and reads its `compose.yaml`, so it goes back as usual. On a
box with no `.deployed` (a stack brought up by hand), the rollback has no commit to check out, reads the
same new `compose.yaml` and meets the same network, so it can end in `FAIL rollback` with the instance
and the backup service stopped; bring the old stack up by hand as below. With another Compose version
it may instead recreate every container on the network, so riders get no answer from Caddy through the
migration and the ready wait, not only for a reload. A `--rollback` across the same change does the
same. Deploy such a tag with the stack down, when the rooms list is empty and at a quiet hour. Run
every line below from `apps/instance/deploy/vps/` in the clone (both scripts find their own folder, and
`docker compose` needs to be in it), **one line at a time**, and stop if a line fails:

```bash
cd apps/instance/deploy/vps            # from the clone's root
sudo bash restic.sh backup             # only on a box with no .deployed (see below)
sudo docker compose down               # never -v
sudo -g docker bash deploy.sh hosted-v<major>.<minor>.<patch>
```

`restic.sh backup` sends the newest local snapshot off the box, so take a fresh one first if the
newest is hours old ([Backup](../operating-an-instance.md#backup)), and it stops with `FAIL credentials` where the off-box backup is not set up: then
keep a copy of the newest local snapshot somewhere else before going on.

`down` keeps the volumes, and with no instance running the deploy's rooms check passes, so check the
rooms list yourself first. The compose file refuses an empty `OYL_INSTANCE_IMAGE`, and `deploy.sh` keeps
it filled in in `.env`. Where `.deployed` records an image and `.env` still names none (a box last deployed
before #5115), run
`sudo env OYL_INSTANCE_IMAGE="$(sed -n 's/^image=//p' .deployed)" docker compose down`. On a box with no
`.deployed`, use the plain `down` above, which takes the image from `.env` (section 5.1); do not pass an
empty `env` override, which beats `.env` and makes `down` refuse.

**With the stack down, the deploy takes no pre-deploy snapshot on a box with no `.deployed`.** The
deploy finds the image to snapshot for from `.deployed`, or from a running instance, and a stack taken
down has neither. Take the backup above before `down`, because the migration then runs with no
pre-deploy snapshot (the local scheduled snapshots remain, but may be hours old), and a `FAIL ready`
has no way back to restore: it only stops the new image, and `--rollback` has nothing to go back to. Going back is then a restore by hand
([Restore](../operating-an-instance.md#restore)). Where `.deployed` records an image, the deploy takes
its snapshot and rolls back as usual, and brings everything up again in steps 4 and 5.

**Taking the stack down gives up the deploy's guarantee that nothing stops before the new image
starts.** A `FAIL` in the lock, the signature check, the way-back check, the preflight, the build,
the image-layer check, the CVE scan or the snapshot happens before the deploy starts anything, so it
leaves the site down. The clone is back on the running commit after those,
so bring the old stack up again from `apps/instance/deploy/vps/` with `sudo docker compose up -d`
(with `OYL_INSTANCE_IMAGE` set as for `down` where `.deployed` records an image), then fix the cause and
deploy again.

The fixed gateways added on 2026-12-10
([#4151](https://github.com/openzigs/onyourleft/pull/4151)) are such a change: a stack brought up by
hand from a commit before them meets it on its first deploy. Changing the subnet (section 5.3) is
another.

Only one `deploy.sh` runs at a time. A deploy or rollback holds a lock on `.deployed.lock` beside
`.deployed` (`flock`, from util-linux, which Debian and Ubuntu install by default). A second run started
while the first holds it stops at once with `FAIL lock`, and changes nothing. The lock goes when the run
that held it ends, however it ends: nothing `deploy.sh` starts is handed the lock. `deploy.sh` makes the
lock file readable by its owner only. `restic.sh build` (section 8.3) holds the same lock, so neither runs
while the other does. A lock file made by an earlier `deploy.sh` keeps the mode it was
made with until the next run, which makes it owner-only.

**A `restic.sh build` that hangs refuses every deploy, and every rollback too**, with `FAIL lock`, for as
long as it runs. When you need to roll back, do not wait for it: stop the build first, then roll back
(section 6.3). Press Ctrl-C in the terminal it runs in. If that terminal is gone:

```bash
pgrep -af 'restic\.sh build'   # each line starts with a process ID
sudo kill <process ID>         # each one it printed
pgrep -af 'restic\.sh build'   # prints nothing once the build has stopped
```

If the last line still prints one after half a minute, use `sudo kill -KILL <process ID>`. Stopping a
build is safe: `.env` keeps the restic image it named, the backups go on with it, and the lock goes with
the run. Never remove `.deployed.lock` instead: that lets a second run start beside the one that hangs.
Run `restic.sh build` again after the rollback.

`kill` stops the script, but the image build it started can go on without it, and leave its image. That
holds up neither the rollback nor the next `restic.sh build`, whose working image has a name of its own, so
clean up afterwards, when `pgrep -af 'restic\.sh build'` prints nothing (a build that runs is using its own):

```bash
pgrep -af 'onyourleft-restic:.*-candidate'   # a step the stopped build left running
sudo kill <process ID>                       # each one it printed, until it prints nothing
sudo docker image ls --format '{{.Repository}}:{{.Tag}}' | grep 'onyourleft-restic:.*-candidate'
sudo docker image rm <name>                  # each one it printed
```

No timer or container runs an image with `-candidate` in its name. After `-KILL` the build's work folder is
left too: `/tmp/tmp.<the letters after "-candidate-">`, which you can remove.

A deploy can take several minutes, most of it the image build. When you run it in an SSH session by
hand, run it inside a terminal multiplexer on the box (`tmux` or `screen`). If the connection drops,
it carries on, and you reattach to see how it ended. Without one, a dropped session can stop
`deploy.sh` between two steps. `oyl-release` (section 6.4) protects its own run from that, but its
output is lost when the connection drops.

### 6.3 Roll back

```bash
sudo -g docker bash apps/instance/deploy/vps/deploy.sh --rollback
```

If it stops with `FAIL lock` because a `restic.sh build` is running or hangs, stop that build first
(section 6.2), then roll back.

This goes back to the previous image and the previous tag's checkout, and starts Alloy as a deploy
does. It does not take `.deployed`'s
word for where that is. Before anything stops, it verifies the previous tag again as a deploy does
(signed by the pinned key, carrying its own name, its commit on `main`). It does this from the clone,
without fetching, so a rollback does not wait on origin. It refuses unless that tag points at the
previous commit and the previous image is the one built from it, or when the snapshot `.deployed` names
is not a snapshot's name in the pre-deploy folder.

It checks the previous commit out with the same checks as a deploy (section 6.2, step 2). If one of
them fails, nothing has been stopped, but the clone is left on the previous commit, not on the one
that is running. A `FAIL` from the tree proof means the clone cannot be trusted: clone the repository
again before the next deploy.

A rollback to a tag whose `networks:` block differs from the running one's meets the same network
change as a deploy: bring the stack down first, as section 6.2 says for a tag that changes the compose
network. That brings the same two costs: the site is down if the rollback stops before it
starts the previous image, and `docker compose up -d`, run from `apps/instance/deploy/vps/` with
`OYL_INSTANCE_IMAGE` set as for `down`, brings the stack back up. If the rollback fails in its checkout,
the clone is left on the previous commit (above): check the running commit out again first.

The one exception is an instance that was running before `deploy.sh` first ran. That instance came from
no tag, so `.deployed` records it with no previous tag or commit. Going back to it checks only that the
image is still on the box: there is no signature, no commit and no checkout, and the rollback says
so. Once the box has recorded a signed tag as the previous one (`tagged=1` in `.deployed`), a previous
image with no tag cannot have come from a deploy, so both a rollback and a deploy refuse it.

The rollback restores the pre-deploy
snapshot first, because the new build's migrations may have moved the database on. Anything written
since the deploy is lost from the instance, and riders' devices still hold their rides. It prints how
long it took. **A rollback is possible for 20 days after the deploy**: the snapshot is removed at 21
days (section 8), and a rollback that finds it gone, or whose snapshot's name says it is 20 days old or
more (a day's margin, so a restore that has started finishes before the prune can reach it), is refused
before anything stops, with a `FAIL` naming that, and going back after that is a restore by hand
([Restore](../operating-an-instance.md#restore)).

Once the previous image is up, the rollback is recorded in `.deployed` before Caddy and Alloy are
started. If either of those then fails, do not run `--rollback` again (it would find no previous image
and refuse); deploy the tag it went back to again, which finishes those steps.

Like a deploy, it first reads the running instance's room counts and stops if any room is running,
or if the counts or `docker compose ps` cannot be read. Wait for the rooms list to empty, or add
`--interrupt-rides` when the rollback cannot wait.

**Across a release-key change, `--rollback` refuses, by design.** After a tag signed by the old key
has brought a new fingerprint (section 6.1), the running copy pins the new key, and a previous tag
signed by the old one fails its check. Refusing is the default because a key is usually changed when
the old one may be compromised. If the old key is compromised, do not go back: deploy a fix forward,
signed by the new key.

If you still need to go back, and you trust the previous tag, run `--rollback` by hand from the copy of
`deploy.sh` in a tag whose tree pins **the key that signed the previous tag**. That copy is not always
the previous tag's own. Say the old key signed `T0` (which pins the old key) and `T1` (which brings the
new fingerprint), and the new key signed `T2`:

- Going back from `T1` to `T0`: `T0` is signed by the old key and its tree pins the old key, so `T0`'s
  own copy is the one to run.
- Going back from `T2` to `T1`: `T1` is signed by the old key, but its tree pins the new one, so `T1`'s
  own copy refuses it as the running copy does. Run `T0`'s copy, which pins the old key.

Below, *previous* is the `previous_tag` that `.deployed` records, and *copy* is the tag whose
`deploy.sh` you run (the same tag as *previous* in the first case).

1. On your own computer, check both tags. `git tag -v hosted-v<previous>` and `git tag -v
   hosted-v<copy>` each show a good signature by the **old** key's fingerprint, and `git show
   hosted-v<copy>:apps/instance/deploy/vps/release-key-fingerprint.txt` is the old key's
   fingerprint. Note what `git rev-parse hosted-v<previous>^{commit}` and `git rev-parse
   hosted-v<copy>^{commit}` print.
2. On the box, in the clone, **first** check that nothing in it can change what git reads or runs, and
   stop here if anything does. Type each command as it is written: the options switch off the
   clone's own hooks, file monitor and pager, and nothing else. A `filter` or an `uploadpack` key, say, still
   runs its program. The first check below looks for the keys that do, before any git runs, so do it first:
   - before any git, read its own files: `cat -v .git/config`, `cat -v .git/config.worktree` if there is one,
     and `ls -A .git/hooks .git/info .git/refs/replace`. The first two set none of the keys listed below
     (`core.askpass` is written there as `askpass` under `[core]`), `hooks` holds only the `.sample` files,
     `info` holds only `exclude`, and `refs` once git has tidied the clone up by itself (or `refs_` and six
     characters, if that was cut short), and `refs/replace` is not there or is empty;
   - no replace refs: `git --no-pager for-each-ref refs/replace/` prints nothing;
   - no graft file: `git --no-pager rev-parse --git-path info/grafts` names a file that does not exist;
   - nothing in its configuration runs a program: `git --no-pager config --list --show-origin` (every
     scope, `config.worktree` included) sets no `gpg.`, `filter.`, `include`, `pager.`, `core.pager`,
     `credential`, `core.hookspath`, `core.fsmonitor`, `core.sshcommand`, `core.askpass`, `core.alternaterefscommand`,
     `gc.recentobjectshook`, `protocol.`, `alias.`, `uploadpack` or `receivepack` key. *copy*'s
     `deploy.sh` may predate the pinned verifier
     ([#3898](https://github.com/openzigs/onyourleft/issues/3898)), and then it trusts all of these;
   - its files are the released ones. Compare them with a fresh clone, in a new folder only you can open.
     `<tag>` is the tag this clone is on, as you know it from your own computer, and `<the clone's folder>`
     is the path `pwd -P` prints in the clone, so run that first:

     ```bash
     cd "$(mktemp -d)" && git clone --depth 1 --branch <tag> https://github.com/openzigs/onyourleft.git fresh && cd fresh
     git tag -v <tag>
     diff -rq --no-dereference --exclude=.git --exclude=.env --exclude=.deployed --exclude=.deployed.lock --exclude=secrets --exclude=secrets-restic --exclude=secrets-alloy . <the clone's folder>
     ```

     `git tag -v` shows a line `tag <tag>` and a good signature by the release key's fingerprint, as your
     own computer shows it. `diff` prints nothing, except `Only in` for a file or folder you put in the
     clone yourself. It leaves out the names that only the box has: your settings, the secrets and the
     deploy's record. **It compares content, not modes or owners**: a file that somebody else owns or can
     write to prints nothing. `deploy.sh` looks for that write on the few files and folders root reads there,
     and says `FAIL clone` (section 6.2); nothing looks at the rest. Then go back to the clone
     (`cd <the clone's folder>`), and remove the new folder.

     **If this clone is on no tag** (it was cloned from `main`, or a commit was checked out by hand), there
     is no release to compare it with. Replace it with a fresh clone of a signed tag before you deploy
     anything from it: the tag that runs, as you know it from your own computer, or your first one before the
     first deploy. Do it between two backups (`systemctl list-timers` shows the next one) and when the rooms list is empty.

     ```bash
     cd <the clone's folder>/..
     git clone --branch <tag> https://github.com/openzigs/onyourleft.git onyourleft-new
     git -C onyourleft-new tag -v <tag>
     git -C onyourleft-new rev-parse HEAD 'refs/tags/<tag>^{commit}'
     ```

     **Stop here, and go on only if it is right**: `git clone` made the folder in this run, `git tag -v` shows
     a line `tag <tag>` and a good signature by the release key's fingerprint, as your own computer shows it,
     and `git rev-parse` prints the same commit twice. If not, remove `onyourleft-new` and change nothing else.

     Next, read what no release can vouch for. The steps below carry over `.env`, `.deployed` (the deploy's
     record) and the folders `secrets`, `secrets-restic` and `secrets-alloy`, and root uses them all. Read
     the first two by eye, in the present clone's `apps/instance/deploy/vps`:

     - `.env` has only settings that you know from `instance.env.example`, with the values you gave them, and no line
       that sets a `COMPOSE_` or `DOCKER_` name: Docker Compose reads those itself, and one can name other files
       to run. `grep -nE 'COMPOSE_|DOCKER_' .env` prints nothing;
     - `.deployed`, if you have deployed, has only `name=value` lines. `commit` is the commit `git rev-parse`
       printed above, `image` is `OYL_INSTANCE_IMAGE` in `.env`, and `previous`,
       `previous_tag` and `previous_commit` are an image and a release you know, or empty: a rollback goes
       where they say.

     If anything there is not yours, stop. Then move the folders, as one command: it stops at the first
     thing that is wrong. `<the clone's folder>` is the path `pwd -P` prints in the clone.

     ```bash
     (
       set -eu
       clone="<the clone's folder>"
       vps=apps/instance/deploy/vps
       state='nothing was moved'
       stop() { trap - EXIT; echo "STOP: $1; $state"; exit 1; }
       trap 'echo "STOP: a command failed; $state"' EXIT
       trap 'exit 1' HUP INT TERM
       # What is carried over, in $names: plain files and folders, in a folder reached through no link.
       carried() {
         if [ "$(cd "$clone/$vps" && pwd -P)" != "$clone/$vps" ]; then stop 'the way to the deploy folder has a link in it, or is not as pwd -P prints it'; fi
         names=''
         for name in .env .deployed secrets secrets-restic secrets-alloy; do
           if [ -e "$clone/$vps/$name" ] || [ -L "$clone/$vps/$name" ]; then names="$names $name"; fi
         done
         if [ -z "$names" ]; then return; fi
         odd="$(cd "$clone/$vps" && sudo find $names ! -type f ! -type d)"
         if [ -n "$odd" ]; then stop "not a plain file or folder: $(LC_ALL=C; printf %q "$odd")"; fi
       }
       cd "$clone/.."
       if [ -e onyourleft-old ] || [ -L onyourleft-old ]; then stop 'onyourleft-old is already there'; fi
       if [ ! -d "onyourleft-new/$vps" ]; then stop 'onyourleft-new is not there'; fi
       carried
       before="$names"
       mv -T "$clone" onyourleft-old
       state='the clone was moved: deploy nothing, and keep onyourleft-old'
       mv -T onyourleft-new "$clone"
       for name in $before; do
         sudo mv -T "onyourleft-old/$vps/$name" "$clone/$vps/$name"
         echo "moved: $name"
       done
       carried
       if [ "$names" != "$before" ]; then stop 'not everything arrived'; fi
       trap - EXIT
       echo 'done: everything arrived, as plain files and folders'
     )
     ```

     It refuses when `onyourleft-old` is already there, because the secrets could stay behind in it, and when
     one of those names, anything in the folders, or the way to them is a link or anything else but a plain
     file or folder. It looks again in the new clone after the moves. Each way it can fail ends in one `STOP`
     line, which says whether anything was moved:

     - `nothing was moved`: this try moved nothing. Put right what the line names, and run it again. A link
       that you did not make is not yours: stop.
     - `the clone was moved`: deploy nothing. What has no `moved:` line is still in `onyourleft-old`.

     **If a try ended part-way, finish it by hand.** The next try says only that nothing was moved, because it
     stops before it moves anything: at `onyourleft-old is already there`, or at `a command failed` when the
     clone's folder is gone. First put right what the first try named.

     - The clone's folder is gone: `mv -T onyourleft-old <the clone's folder>` puts it back, and you can start
       again.
     - The new clone is in its place: move each of the five names that is still in
       `onyourleft-old/apps/instance/deploy/vps` to the same place in the new clone, one at a time, with
       `sudo mv -T`. Then, in the new clone's `apps/instance/deploy/vps`, `sudo find .env .deployed secrets*
       ! -type f ! -type d` prints nothing (leave out `.deployed` if you have not deployed), and that counts
       as the `done:` line.

     Go on only after the `done:` line. `.env` and `secrets` must have a `moved:` line, and `.deployed` if you
     have deployed: if one is missing, deploy nothing and keep `onyourleft-old`. **Before anything is deployed
     or started, read `.env` and `.deployed` again, now in the new clone**, for the same things as above:
     somebody else could have changed them after you read them the first time.

     Then, if the stack is running, start Caddy and Alloy again, because both still
     read the old folder (leave `alloy` out until section 7.3 is done):

     ```bash
     cd <the clone's folder>/apps/instance/deploy/vps
     sudo docker compose up -d --no-deps --force-recreate caddy alloy
     ```

     Then deploy that tag (section 6.2). Remove `onyourleft-old` only when `check.sh --inside` passes and
     `ls -A onyourleft-old/apps/instance/deploy/vps` shows none of the five names above.

   Then check that the clone has no changes to tracked files: `git --no-pager
   -c core.fsmonitor=false -c core.hooksPath=/dev/null status --porcelain --untracked-files=no
   --ignore-submodules=dirty` prints nothing. Check that the box's tags are the ones you checked: `git
   --no-pager rev-parse hosted-v<previous>^{commit}` and `git --no-pager rev-parse
   hosted-v<copy>^{commit}` print the same commits as on your computer, and the first is also the `previous_commit` in
   `apps/instance/deploy/vps/.deployed` (`sed -n 's/^previous_commit=//p'
   apps/instance/deploy/vps/.deployed`). If any of them differs, stop here. Then check out the commit
   you verified, not the name: `git --no-pager -c core.fsmonitor=false
   -c core.hooksPath=/dev/null checkout --detach "hosted-v<copy>^{commit}"`, and check that
   `git --no-pager rev-parse HEAD` prints the commit you noted for *copy*. A local branch named for the tag would
   otherwise win.
3. Run that copy's rollback: `sudo -g docker bash apps/instance/deploy/vps/deploy.sh --rollback
   [--interrupt-rides]`. It verifies the previous tag against the old key, restores the pre-deploy
   snapshot and starts the previous image, as above. That copy is the `deploy.sh` of an older tag,
   without any hardening added to the script since. **A copy older than
   [#3896](https://github.com/openzigs/onyourleft/issues/3896) rewrites `.deployed` without `tagged=`**,
   which resets the no-tag latch: after it, a later rollback or deploy will take an image from no tag
   as the way back again. Add `tagged=1` to `.deployed` by hand after it. **A copy older than
   [#5115](https://github.com/openzigs/onyourleft/issues/5115) leaves `.env` naming the newer image** while
   the previous one runs, and a `docker compose up` by hand would then start the newer one and migrate the
   database again. Set `OYL_INSTANCE_IMAGE` in `.env` by hand to the image `.deployed` names
   (`sed -n 's/^image=//p' apps/instance/deploy/vps/.deployed`).
4. If step 3 refuses **before** it stops anything (a `FAIL rollback` line about the tag, the image or
   `.deployed`), nothing has been gone back to, and the clone is left on *copy*'s checkout, not on what
   runs. Check the running commit out again: `git --no-pager -c core.fsmonitor=false
   -c core.hooksPath=/dev/null checkout --detach "$(sed -n 's/^commit=//p'
   apps/instance/deploy/vps/.deployed)"`. If it refuses **after** it has checked *previous* out, the
   clone is on *previous*, not *copy*, and the instance may be stopped. Read the `FAIL` line:
   - **The snapshot did not restore**: do not start any instance, and do not deploy forward. Put right
     what the line names, check *copy* out again as in step 2, and repeat step 3: it does the same
     restore first. [`docs/operating-an-instance.md`](../operating-an-instance.md) says more, under
     "If `deploy.sh` says that the snapshot did not restore".
   - **The previous image did not come back ready**: the snapshot is restored. Start the instance that
     `.deployed` names again, or deploy forward, before anything else.
5. Which key the box pins afterwards: the rollback checks *previous* out, so the box pins the key in
   *previous*'s tree.
   - From `T1` to `T0`: the **old** key. The next deploy must be a tag signed by the old key, and to
     move to the new key again you need another tag signed by the old key that brings the new
     fingerprint (section 6.1).
   - From `T2` to `T1`: the **new** key, which `T1` brought. The next deploy is a tag signed by the
     new key, as before.

### 6.4 From your own computer: `oyl-release`

`apps/instance/deploy/vps/oyl-release.sh` does a release in one command on your own computer: it signs
the tag, pushes it, and runs `deploy.sh` on the box over the tailnet. No workflow runs it. It needs your
release key, whose passphrase gpg asks for, and your own SSH key, so nothing happens without you.

Once, in your shell's profile (never in a file you commit):

```bash
export OYL_VPS_SSH_HOST=<your SSH config Host alias for the box>
export OYL_VPS_CLONE=<path of the box's clone>   # optional; default onyourleft, in the login directory; no ~
alias oyl-release='bash <path of your clone>/apps/instance/deploy/vps/oyl-release.sh'
```

The alias names a `Host` entry in your own `~/.ssh/config`, which holds the box's tailnet name, the
user and the key. The repository never holds any of them.

Release, from a clone on `main` with no changes to tracked files and level with origin's `main`:

```bash
oyl-release <version>            # for example 0.10.0, which makes and deploys hosted-v0.10.0
```

The version is the bare number, or the whole `hosted-v` tag name. A `v…` version is refused: that is
the product releases' series, and its tag would start the app's release.

Deploy a hosted tag that is on origin already, pushed by an earlier run that the box refused (rooms
running, for example):

```bash
oyl-release --deploy <version>   # for example 0.10.0
```

Roll back:

```bash
oyl-release --rollback
```

A release refuses, before it pushes anything or reaches the box, when `OYL_VPS_SSH_HOST` is not set,
`OYL_VPS_CLONE` is not a plain path, the version does not make a hosted tag, the clone has changes to
tracked files, is not on `main`, or is behind or ahead of origin's `main`, or a tag of that name exists
here or on origin. It signs the tag with the key pinned in `release-key-fingerprint.txt` and checks it as
`deploy.sh` does; a tag that fails that check is deleted and never pushed. Then it pushes that one tag
and no other, even with git's `push.followTags` set. It runs `sudo -g docker bash deploy.sh <tag>` in
the box's clone (section 6.2), prints its `PASS` and `FAIL` lines as they come, with every byte but printable ASCII dropped so that
nothing from the box can send your terminal an escape sequence, and exits with its exit code. Exit 255 is ssh's own:
the box was not reached, or the connection dropped (below).

`--deploy` makes no tag and pushes nothing. It fetches the tag from origin and checks it on your
computer as `deploy.sh` will: signed by the pinned key, carrying its own name, on `main`. Only then does
it run `deploy.sh <tag>` on the box. A tag of that version already on origin makes a plain
`oyl-release <version>` refuse and point you to `--deploy`.

If you interrupt a release (Ctrl-C) after it has signed the tag and before it has pushed it, the signed
tag is left in your clone only, and nothing reached origin or the box. Running it again refuses, because
the tag exists here but not on origin. Delete it with `git tag -d hosted-v<version>` and run
`oyl-release <version>` again.

Before it signs the tag, `oyl-release` asks for **your sudo password on the box**, without echoing
it; an empty one is refused there and never sent. For a new release it then tries the password on the
box with a sudo that runs nothing (`sudo -k -S -p '' -g docker true`), so a password the box refuses
costs no signed and pushed tag. That is a second SSH login and sudo, and so a second pair of pushes
(section 7), for each release; `--deploy` and `--rollback` push no tag and skip it. Your sudo rule
must therefore let you run `true` with the `docker` group, not only `deploy.sh`: a rule narrowed to
`deploy.sh` refuses that trial, and so every release (the stock `%sudo ALL=(ALL:ALL) ALL` allows
both). A box the trial cannot reach is exit 255, as for every other SSH failure. You type the
password on every release and rollback: there is no passwordless sudo rule (owner decision, 2026-12-06). The SSH
session has no terminal for sudo to ask on, so `oyl-release` sends the password on the session's
standard input to `sudo -S`, which reads it from there. It is never in an argument, never
printed and never stored, and `deploy.sh` itself never reads it. If sudo refuses it, nothing runs on
the box and `oyl-release` prints `FAIL sudo -- deploy.sh did not start on the box`. sudo's own message
is printed above that line. Everything the box writes, on either output, reaches your terminal with
its control characters removed, in the order the box wrote it: its PASS and FAIL lines on standard
output, everything else (progress, sudo's messages) on standard error. A line counts as a PASS or
`FAIL` line only as it arrived: one that starts with a tab or a carriage return goes to standard
error.

`--rollback` runs `deploy.sh --rollback` the same way and checks nothing on your computer. Add
`--interrupt-rides` to any of the three only when it cannot wait (sections 6.2 and 6.3): it is passed to
`deploy.sh` only when you type it.

If the connection drops during a deploy or a rollback, `deploy.sh` carries on to the end on the box:
the command `oyl-release` sends ignores the hang-up and the broken pipe. You lose its output. Exit 255
then comes with a line that says the connection dropped and the deploy or rollback may have finished on
the box. If the box sent lines but no `PASS` or `FAIL` line yet, it says the connection dropped
after the box answered and `deploy.sh` may have started there. `oyl-release` says the box "was not
reached" only when nothing at all came from it. SSH in and
read `.deployed` beside `deploy.sh`, or run `docker compose ps`, to see how it ended. After a deploy
you can also run `oyl-release --deploy <version>`: if that tag is already deployed, it builds nothing
and finishes the deploy's last steps (section 6.2).
On a connection you do not trust, SSH in and run `deploy.sh` by hand inside `tmux` or `screen`
(section 6.2).

**Ctrl-C ends only the `ssh` on your computer.** Once `deploy.sh` has started on the box, nothing on your
computer can stop it: it carries on to the end, as after a dropped connection. To see how it ended, SSH
in and read `.deployed`.

If `--deploy` fetched the tag and the tag then failed a check, it deletes the tag from your clone again,
so a corrected tag of that name on origin is not refused later. A tag that was in your clone before is
never deleted.

## 7. Alerting off the box

The box tells you when it is down and when someone is on it, from outside it: an alert must still arrive
when the box cannot send one. Four free services do the telling, each set up in **your own account**,
never in the repository: **Grafana Cloud Free** (metrics and alert rules, delivering by email and ntfy),
**healthchecks.io** (the daily check's dead man's switch), **Better Stack Free** (an uptime monitor on the
public hostname) and **ntfy** (pushes to your phone). Contact points, notification policies, topics and
ping URLs live in those accounts and your password manager. None of them is written in the repository, an
issue or a pull request.

There is no error tracker that captures requests, and no fail2ban or CrowdSec: each would keep riders'
addresses. `check.sh --inside` fails if one is installed or running.

### 7.1 What runs

- **Alloy**, the `alloy` service in `compose.yaml` (a Docker Hardened Image, pinned by digest). It scrapes
  the instance's `/metrics` with the instance's metrics token, its `/ready`, Caddy's internal metrics
  listener and the host's numbers, keeps only the metric names on the allowlist in
  `apps/instance/deploy/vps/alloy/config.alloy`, and writes them to your Grafana Cloud stack with a token
  that can only write metrics. **Metrics only: it sends no logs.** It publishes no port, its reporting to
  Grafana is off, and its HTTP server (it has no switch that turns it off) listens only on its own
  container's loopback.
- **`host-metrics.sh`**, every minute on a timer: what only the host can see (the fullest disk, the bytes
  sent, container restarts, an image that is not the one `compose.yaml` pins, a public listening socket
  out of place, unattended-upgrades failing), written to `/var/lib/onyourleft/host-metrics/` for Alloy. The image,
  listener and upgrade numbers come from `check.sh`'s own checks.
- **`login-push.sh`**, from sshd's and sudo's PAM session stacks: an ntfy push on every SSH login and every
  `sudo`. Not `su`, cron or the console (#3856): SSH over the tailnet is the only way onto the box and
  `sudo` the only way up from the ops user, and both push. `su` to root needs root's password, which
  Ubuntu's image locks and this guide never sets. The message is one of two fixed sentences: **no username, address, host name or command**. It is
  `optional`, so a push that fails never blocks a login, and it waits at most five seconds for ntfy,
  over IPv4 first (section 7.4).
  It runs as root, and Ubuntu's sshd stack loads each user's `~/.pam_environment` (`pam_env.so
  user_readenv=1`), so a user could set any variable in the hook's environment. So `alerting.sh`
  puts its line **first** in each stack, above `pam_env`, with `type=open_session`, so it never runs
  at session close, when that environment is loaded. The hook is a `/bin/sh` script with no test
  seam that reads nothing from its environment but the PAM type and service. `login-push.drill.sh`
  plants `LD_PRELOAD`, `BASH_ENV` and the rest on a real Ubuntu 24.04 login and shows that none of
  them runs as root.
- **`daily-check.sh`**, once a day on a timer: `check.sh --inside`. All `PASS` pings your healthchecks.io
  check; any `FAIL` sends a generic ntfy push instead and no ping, so healthchecks.io alerts too. Read
  what failed on the box, over the tailnet.
- **The instance itself**, once you have given it a topic of its own: a push for what happens on the admin
  pages and for a new report or notice. Optional, and off until then. Section 7.5 sets it up and lists
  every push.

### 7.2 The alert rules

`apps/instance/deploy/alerting/rules.yaml` holds the rules, in Grafana's provisioning format: the instance
down or not ready for 5 minutes, Caddy down, the disk over 80%, a container restart, image drift, a new
public listening socket, an unattended-upgrades failure, more than 4 GiB sent in an hour, the host's numbers
stale, a mail send failure and a mail budget refusal, a push from the instance that was not taken
(section 7.5), and the month's committed spend (the hosting bill,
settled hosted AI and open reservations) at **50% and 80%** of the ceiling, and once the ceiling has no
room for one more job's worst case and refuses new jobs (`oyl_hosted_ai_ceiling_reached`, section 5.6),
and the shared AI key's prepaid credit running out. **Every rule alerts on no data**: a metric that stops
arriving is an alert, so a dead instance cannot hide spend. The file has no contact point, receiver or
notification policy; you set those in the stack.

To import it, replace `${OYL_GRAFANA_PROMETHEUS_UID}` with the UID of the stack's Prometheus data source
(its settings page shows it), then use **Alerting > Alert rules > Import** in the stack. Point the rules'
notification policy at an email contact point and an ntfy one. The email one must work: ntfy can refuse
Grafana's messages (section 7.4).

- **The two mail rules need a mailer** (#3856). `oyl-mail-failed` and `oyl-mail-budget-refused` read
  series that the instance writes only once email is set up (section 5.5). Until then they alert on no
  data, so import them only once the box sends mail.
- **The phone push rule needs a build with [#5124](https://github.com/openzigs/onyourleft/issues/5124)**:
  import `oyl-phone-alert-failed` once that build is deployed, or it alerts on no data. Send it by email:
  it says that a push did not go.
- **The credit rule needs Share mode** ([#5168](https://github.com/openzigs/onyourleft/issues/5168)).
  `oyl-ai-no-credit` reads a count that the instance writes only while `OYL_INSTANCE_SHARED_MODEL` is on
  (section 5.6), so import it once Share mode is on, or it alerts on no data. If you turn Share mode off,
  pause the rule. It is one alert for as long as calls are refused, however many there are, and it ends an
  hour after the last refusal. If nobody asks for hosted AI for an hour while the credit is still out, it
  ends too, and comes back at the next refused call. **It hears only a service that answers `402`.** One
  that reports used-up credit, or a monthly limit reached, with another status (`429`, for one) does not
  fire it, while riders' calls are refused. Check what yours answers for both when you choose it.
- **The listener rule counts public sockets only** (#3856): anything listening publicly other than 80
  and 443, and sshd off the tailnet. A socket on loopback, on the tailnet or on a Docker bridge is not
  counted.
- **Each host number is one series.** Container restarts are summed per compose service, and a
  `docker compose run` container is left out (#3856). Two lines with the same labels would fail the
  whole scrape, and every host rule would alert on no data at once.

### 7.3 Set it up

On the box, over the tailnet, once the stack has started (the instance makes its metrics token on its
first start):

1. Put your ntfy topic's URL and your healthchecks.io check's ping URL into two root-only files, typing
   or pasting each from your password manager (nothing is echoed, and the shell history keeps nothing):

   ```bash
   sudo install -d -m 700 /etc/onyourleft
   sudo tee /etc/onyourleft/ntfy-url > /dev/null
   sudo tee /etc/onyourleft/healthchecks-url > /dev/null
   ```

   End each with Enter, then Ctrl-D.
2. Make a Grafana Cloud access policy token with the `metrics:write` scope only, and put it in
   `secrets-alloy/remote-write-token` beside `compose.yaml` the same way:

   ```bash
   sudo install -d -m 700 apps/instance/deploy/vps/secrets-alloy
   sudo tee apps/instance/deploy/vps/secrets-alloy/remote-write-token > /dev/null
   ```

3. Check that `.env` sets both `security.txt` settings (section 5.1, step 2): from this step on, the
   daily check's one failure for them would hide every other. Then run `alerting.sh`. It copies the scripts to `/usr/local/lib/onyourleft/` (root's: PAM and the timers
   never run the checkout, which the ops user can write), hooks the push into PAM, turns the two timers
   on, makes `secrets-alloy/` and its files Alloy's (uid 473, mode 0400) with a copy of the instance's
   metrics token, and checks the two root-only files. Then it sends **one test push**, "On Your Left: a
   test", and FAILs if ntfy does not take it (section 7.4). Look for it on your phone: `PASS` says that
   ntfy took it, not that your phone got it. `PASS the instance's phone pushes are off` is right until
   you give the instance a topic of its own (section 7.5). It prints `PASS`/`FAIL` lines and nothing else, and a second
   run changes nothing, though it sends the test push again:

   ```bash
   sudo bash apps/instance/deploy/vps/alerting.sh
   ```

4. Start Alloy: run the deploy of the tag that is deployed again (section 6.2). It builds nothing,
   and now that `secrets-alloy/` is there it starts Alloy. Then run `check.sh --inside` (section 4.2).
5. **Fire drill.** Stop the instance (`sudo docker compose stop instance`) and note when the email, the ntfy
   push and the uptime monitor each fire; start it again. Log in over SSH and run `sudo true`, and note
   each push. Record the timings only, never a screenshot or a value.

Run `alerting.sh` again whenever the instance makes a new metrics token: Alloy reads its own copy.

**Run `alerting.sh` again after every deploy and rollback.** PAM and the timers run root's copies of the
scripts in `/usr/local/lib/onyourleft/`. `deploy.sh` runs as you and cannot write those copies, so until
`alerting.sh` runs they are the previous tag's. A run that finds them current changes nothing, and still
sends its test push.

### 7.4 ntfy's free quota, and why email must work

ntfy.sh's free plan takes a limited number of messages a day and answers the rest with HTTP 429
([#5070](https://github.com/openzigs/onyourleft/issues/5070)). It counts them **per network address, not
per topic**: over IPv4 each address has its own quota, and over IPv6 a whole prefix shares one (a /64,
by [ntfy's default](https://docs.ntfy.sh/config/)). A provider can give your box one IPv6 address inside
a prefix it shares with other customers, so a neighbour can use up the day's messages before your box
has sent any.

- **From the box**, `login-push.sh`, `daily-check.sh` and `alerting.sh` send over IPv4 first, whose
  address is the box's own, and over IPv6 only when that fails.
- A login push that is refused prints nothing, on purpose, so that it never blocks a login. The test push
  of `alerting.sh` is where you see it. `FAIL a test push taken by ntfy` means that the topic file is
  empty or not an `https` URL, that the box cannot reach ntfy, or that both quotas are used up. The
  quota comes back within a day.
- **From Grafana, assume the same limit.** Its contact points send from addresses that Grafana Cloud's
  customers share, so another customer can use up that quota too, and nothing on the box can change it.
  **Email is the contact point that must work**: point every rule at it, and treat ntfy as the faster
  extra.

### 7.5 What the instance pushes

The instance can push what happens on its admin pages, and each new report or notice, to your phone
([#5124](https://github.com/openzigs/onyourleft/issues/5124)). It is off until you give it **a topic of
its own, a second one**.

⚠️ **Never the box's topic.** Whoever knows an ntfy topic reads every push to it and can send their own,
and the instance's container can read the one it is given. The box's topic carries the login and `sudo`
pushes, which must stay good when the instance cannot be trusted. So the box's topic stays in a file only
root can read, the instance is given another, and `alerting.sh` and `check.sh --inside` both fail when the
two are the same.

**To turn it on**, in this order:

1. On your phone, in the ntfy app, subscribe to a new topic with a long random name (30 characters or
   more; make it in your password manager and keep it there). Keep the box's topic subscribed. Give each
   a name of its own in the app, so you can tell the two apart.
2. On the box, over the tailnet, write its URL into a third root-only file, pasting it from your password
   manager. End with Enter, then Ctrl-D:

   ```bash
   sudo tee /etc/onyourleft/ntfy-url-instance > /dev/null
   ```

3. Run `alerting.sh`. It makes the file root's (mode 0600), refuses it when any part of its path is the
   box's topic, and
   copies it to the instance's `secrets/ntfy-url` (uid 1000, mode 0600). The instance reads it within ten
   seconds and is not restarted. Look for `PASS the instance pushes to a topic of its own`:

   ```bash
   sudo bash apps/instance/deploy/vps/alerting.sh
   ```

4. Send one test push, from the instance and by the way its alerts go. `docker compose` works only in the
   deploy folder, so go there first, and it needs the running image in `.env` (section 5.5 step 5):

   ```bash
   cd apps/instance/deploy/vps
   sudo docker compose exec instance node src/operator/cli.ts phone-alerts test
   ```

   It prints `"taken":true` when ntfy took the push, and otherwise says why, never naming the topic. Look
   for "A test push from the instance. Admin sign-ins, passkeys and new reports push here." on your phone,
   **under the new topic**. The test push of `alerting.sh` answers for the box's own scripts, and arrives
   under the other.

**To turn it off**, remove `/etc/onyourleft/ntfy-url-instance` and run `alerting.sh`, which removes the
instance's copy. A file that is empty, or that `alerting.sh` refuses, takes the copy away too, and is a
`FAIL` until it is put right. With no such file both scripts say `PASS`, and that the instance's phone pushes are off.

**This is all of them, word for word** (`apps/instance/src/alerts/phone-alerts.ts`; a test holds this
table to it):

| When | What the push says | More than one at once | At most one every |
| --- | --- | --- | --- |
| somebody signs in to the admin pages, with a passkey or a one-time code, on either listener | Somebody signed in to the admin pages. | Somebody signed in to the admin pages more than once. | 5 minutes |
| a passkey is added on the admin pages | A passkey was added to the admin pages. | More than one passkey was added to the admin pages. | 5 minutes |
| a passkey is confirmed on the server (`admin-passkeys confirm`) | A passkey for the admin pages was confirmed on the server. It can make changes now. | More than one passkey for the admin pages was confirmed on the server. They can make changes now. | 5 minutes |
| a session that is signed in is refused a change, **the first time**: its passkey check did not pass (the passkey is not confirmed on the server, say, or was just used elsewhere), it was opened with a one-time code, it asked too often, or what it sent was not one of the changes. Adding a passkey is a change too, and is refused when the check fails or when a passkey opened the session | Somebody signed in to the admin pages was refused a change. | Somebody signed in to the admin pages was refused more than one change. | 15 minutes |
| the passkey check that a page about riders asks for is refused because the passkey's signature counter did not rise, **the first time**: the passkey may have been copied | The admin pages refused a passkey, because it may have been copied. | The admin pages refused a passkey more than once, because it may have been copied. | 15 minutes |
| five or more admin sign-ins are refused within an hour for a wrong code or passkey, or too many tries | Several sign-ins to the admin pages were refused. | Several sign-ins to the admin pages were refused. | 60 minutes |
| five or more admin sign-ins are refused within an hour because they came from an address you did not list (`OYL_INSTANCE_ADMIN_ADDRESSES`) | Several sign-ins to the admin pages came from outside your address list and were refused. | Several sign-ins to the admin pages came from outside your address list and were refused. | 120 minutes |
| the admin pages have shown riders 200 times in the last 24 hours, counted over every session: a page of ten riders counts as ten, and a rider shown twice counts twice. | The admin pages have shown riders’ details 200 times in the last day. | The admin pages have shown riders’ details 200 times in the last day. | 5 minutes |
| the admin pages have shown riders 1,000 times in the last 24 hours, counted over every session: a page of ten riders counts as ten, and a rider shown twice counts twice. | The admin pages have shown riders’ details 1,000 times in the last day. | The admin pages have shown riders’ details 1,000 times in the last day. | 5 minutes |
| the admin pages have shown riders 5,000 times in the last 24 hours, counted over every session: a page of ten riders counts as ten, and a rider shown twice counts twice. | The admin pages have shown riders’ details 5,000 times in the last day. | The admin pages have shown riders’ details 5,000 times in the last day. | 5 minutes |
| a rider reports somebody, or a room flags a rider | A new report from a rider or a room is waiting for you in Moderation. | New reports from riders or rooms are waiting for you in Moderation. | 30 minutes |
| anybody sends a notice from `/report` | A new notice from the public page is waiting for you in Moderation. | New notices from the public page are waiting for you in Moderation. | 60 minutes |

- **Never** a name, an account id, an address, a link or a word of a report: ntfy is another company's
  server, and whoever knows the topic reads every push. Read what happened on the admin pages (*Log*)
  and in the app (*Moderation*).
- **A push you did not cause is the alert.** For a sign-in or a passkey that was not you, start with the
  admin sign-in's row of [the secrets table](vps-runbooks.md#12-held-off-the-box). **Do the same for a
  refused change that was not you**: somebody has a signed-in session and could not pass the passkey
  check. Your own check that failed or ran out of time pushes it too.
- **A burst is one push.** The first goes within about ten seconds (anything refused, within about a
  minute more). What follows inside the limit is held, and goes as one push when it ends; none is dropped.
- **Noise does not hide the serious kind.** Each kind has a limit of its own, so a flood of notices holds
  back no report, and refusals for the address hold back none for a code or a passkey.
- **What needs no admin sign-in is at most 108 pushes a day**: 48 for reports, 24 for notices, 24 for
  refused codes and passkeys, 12 for refused addresses. Refused changes are at most 96 more, and need a
  signed-in session. All of these count against the box's ntfy quota (section 7.4), whichever topic they
  go to.
- **A form that has expired, or that came from another site, pushes nothing.** It is refused before any
  code, passkey or change is looked at. The *Log* counts both.
- **A push that fails changes nothing else.** The instance reads its own log and queue to know what to
  push, so no sign-in, passkey, report or notice waits for it. Each push has a hard limit of about 20
  seconds, whatever the push server does. A failure is counted
  (`oyl_phone_alerts_failed_total`, which `oyl-phone-alert-failed` alerts on), logged as `phone-alert` with
  a fixed code (`timeout`, `connection`, `tls`, `quota`, `refused-by-server`, `topic-file` or `stopping`),
  shown under *Recent problems*, and tried again when the limit allows.
- **What is not pushed:** what happens while the instance is stopped, and up to the last ten seconds
  before a crash. The logs keep both.
- **After a compromise of the instance**, its topic is known: change it
  ([runbooks 2.1](vps-runbooks.md#21-only-the-instance-is-compromised)).

## 8. The off-box backup and the restore drill

The `backup` service keeps a few local snapshots on the box (section 5). **restic** copies them off the
box every 6 hours, encrypted on the box before anything leaves it, to a **Backblaze B2** bucket over B2's
S3 API ([#3731](https://github.com/openzigs/onyourleft/issues/3731)). Once a month, a **restore drill**
proves the copy gives back a working instance. The instance does not see any of this: what its own pages
say about the copy is in section 5.3.

There are three places the data is, and they are kept apart:

1. **The local snapshots**, in the backup directory on the box (`OYL_BACKUP_DIR`).
2. **The restic set** on B2, encrypted with the restic password.
3. **The provider's automatic disk backup** of the whole box. Keep it on: it is the fastest way back from a
   broken box, and it is not a replacement for the other two. **Set it to keep images by age, 7 days
   or fewer** (not 7 images by count: one that skips a day then holds the oldest for longer): it copies the local snapshots and `pre-deploy/` with the rest of the disk, and the 30-day
   bound below counts on it. Nothing on the box can read that setting back, so check it in the
   provider's console when you set the box up and whenever you change the plan.

"Held outside both backup sets" means outside the local snapshots **and** outside the restic/B2 set.
The restic password and the instance's secret key (`secrets/`) are held that way: in the password
manager, never in a snapshot, and never mounted into the `backup` or `restic` containers (the instance's
secrets are mounted into the instance alone, and restic's own credentials into restic alone;
`apps/instance/src/vps-compose.test.ts` holds both). The provider's disk backup does copy the box's
disk, `secrets/` included, so treat its access as you treat the box's.

**What is not backed up: a room's route.** A room's route is the creator's own file, real coordinates
and all, kept only while the room is open. The local snapshot copies the synced files' store
(`blobs/objects`) and not the rooms' (`blobs/rooms`), so neither the local snapshots nor the restic set
hold a route. A restored instance does not resume a room, and the creator's app still holds the route.
`apps/instance/src/operator/commands.test.ts` backs up an instance with an open room and finds no part
of its route in the snapshot.

**What restic copies: the newest local snapshot, and nothing else.** The older local snapshots (a day
of them), `pre-deploy/` (the snapshots `deploy.sh` takes for a rollback), a snapshot still being
written, and anything else put in the backup folder are
all left out: restic leaves out the whole folder and lets only the newest snapshot back in. So once a newer local
snapshot no longer holds something a rider erased, no new restic snapshot holds it either.

**How long a pre-deploy snapshot lives: 21 days**
([#3980](https://github.com/openzigs/onyourleft/issues/3980)). `deploy.sh` keeps the last three by
count, however old, and with rare deploys they would hold an erased rider for months. So
`restic.sh backup`, every 6 hours from its timer, first removes each one in `pre-deploy/` taken 21 days
ago or more (the time is in its name; a partial one too), before it checks restic's credentials or the
local snapshots. The setting is `VPS_PRE_DEPLOY_KEEP_DAYS` in `lib.sh`. It prints a `PASS pre-deploy`
line saying how many it removed. One it cannot remove (read back inside the folder it removed in,
never through the path), a `pre-deploy` that is a symlink or a plain file, a `pre-deploy` it cannot list, and anything in it that it cannot date
([#3986](https://github.com/openzigs/onyourleft/issues/3986)) are each a `FAIL pre-deploy` line: the
backup still runs, and its check is not pinged, so it reaches you as a missed ping. "Cannot date" means
a name `deploy.sh` does not write (a hand copy such as `snapshot-…Z.bak`), a time that cannot be (30
February) or is still ahead of the clock, or anything that is not a folder. It is left there, because
nothing is removed that cannot be identified: move it off the box or delete it by hand. Data erased
from the instance after a deploy is then on the box, or in a disk image of it, for at most **29 days 6
hours 10 minutes**, inside the privacy policy's 30 days:

| From the erasure | At most |
| --- | --- |
| in a pre-deploy snapshot taken before it: 21 days after the deploy, then until the next `restic.sh backup` (its timer adds up to 10 minutes at random) | 21 days 6 hours 10 minutes |
| in the provider's newest disk image taken before that run, kept 7 days | 7 days |
| until the provider deletes that image | 1 day |

That holds while the backup timer runs (a stopped one is a missed ping), while the prune succeeds on
its first due run (a `FAIL pre-deploy` is a missed ping, and the time it takes to fix comes out of the
17 hours 50 minutes left), and while the provider keeps images by age, 7 days or fewer. The local
snapshots are held for a day and are well inside it.

### 8.1 Once: the bucket and its key

With the B2 command-line tool on your own computer (not on the box), signed in with the account's
master key, which never goes on the box:

1. A **private** bucket, used for nothing else.
2. Its lifecycle rule: **`daysFromHidingToDeleting: 21` and nothing else** (no
   `daysFromUploadingToHiding`, and for the whole bucket: an empty `fileNamePrefix`). A file restic
   prunes, or a stolen key hides or uploads over, is kept for 21 days before B2 deletes it. 21 is the
   longest the privacy policy allows (8.3). It is also the window in which files a stolen key hid can be
   recovered (8.4), so it must not be short either: `check.sh --inside` reads the rule back from B2 and
   FAILs one under 14 days or over 21, a second one, or none.
3. The **box's key**, **made with the CLI**, limited to that one bucket, with exactly `listBuckets`,
   `listFiles`, `readFiles` and `writeFiles`: **no `deleteFiles`**, and nothing else either (no
   `writeBuckets`, which could shorten the lifecycle rule, and none of the retention capabilities).
   Without `deleteFiles` the key can hide a file but never delete one, so a stolen key cannot destroy
   the history. `check.sh --inside` FAILs a key with any capability but those four, or with more than one
   bucket. It asks B2's own API, version 4, which is the one that answers for a key made now. `B2 refused
   the sign-in: HTTP 401` there means the key in `secrets-restic/b2-credentials` is wrong or was deleted;
   any other status is B2's or the check's own trouble, not the key's rights.
4. The **drill's key**, for the monthly drill (8.5) on your own computer: the same bucket, with only
   `listBuckets`, `listFiles` and `readFiles`. It cannot write, hide or delete anything, and the drill
   needs no more, because it restores with `--no-lock`. **Never copy the box's key off the box.**

Check each command's current syntax with `b2 --help`; the tool's flags change between versions. The
bucket name, the key ID and the key are deployment values: they go in the password manager and in the
files below, and never in the repository, an issue or a pull request.

**Does `forget --prune` work with that key?** restic removes what it prunes, which this key can only
hide. Record the answer in the pull request that sets the box up (`PASS` or `FAIL` only). If it does not
work, prune **off the box**: make a second key for the same bucket with `deleteFiles`, keep it only on
your own computer, run `bash apps/instance/deploy/vps/restic.sh forget` from a clone there with that
key in its own `secrets-restic/`, and turn the box's forget off:
`sudo systemctl disable --now onyourleft-restic-forget.timer`. **The retention bound in 8.3 then holds
only as long as that off-box forget runs at least every 6 hours**, which a person cannot keep up: if it
comes to this, the bound and the privacy policy's sentence need the owner's decision before the first
backup holds rider data.

### 8.2 Once: the credentials folder

In `apps/instance/deploy/vps/` on the box, make `secrets-restic/`, owned by uid 1000 (restic runs as
that user), the folder mode 0700 and every file 0600. Git ignores it and `REL003` refuses it:

| File | What it holds |
| --- | --- |
| `repository` | `s3:https://<the bucket's S3 endpoint>/<bucket>` |
| `restic-password` | a long random password (`openssl rand -base64 32`); also in the password manager |
| `b2-credentials` | the key, as an AWS credentials file: a `[default]` line, then `aws_access_key_id = <key ID>` and `aws_secret_access_key = <key>` |
| `ping-backup` | the healthchecks.io ping URL of the 6-hourly backup |
| `ping-forget` | the ping URL of the forget and prune, every 6 hours |
| `ping-check` | the ping URL of the weekly check |

restic reads the first three inside its container, each from its file: nothing is in the environment
but where each file is. The ping URLs are read by `restic.sh` on the host, because the restic image has
no shell and no curl, and each goes to curl on its standard input, never on a command line.

**Without the restic password the restic set cannot be read by anyone, you included.** Keep it in the
password manager before the first backup.

`check.sh --inside` FAILs if `secrets-restic/` is not uid 1000 and 0700, if any file in it is not uid 1000
and 0600 (a file typed in with `sudo` and the default umask is readable by every user on the box), or if
any running container but restic mounts it.

### 8.3 Build, initialise, schedule

```bash
sudo bash apps/instance/deploy/vps/restic.sh build            # after each deploy, too (check.sh FAILs until you do)
sudo bash apps/instance/deploy/vps/restic.sh init             # once
sudo bash apps/instance/deploy/vps/restic.sh backup           # the first backup, by hand
sudo bash apps/instance/deploy/vps/restic.sh install-timers   # once
```

- **`build`** builds the restic image from `restic/Dockerfile` at the commit `deploy.sh` verified and
  refuses any other checkout. Docker Hardened Images have no restic image, so it is compiled from
  restic's signed source release, pinned by its SHA-256, on the mirrored DHI Go image, and the static
  binary copied onto the DHI `static` image, which has no shell. The build is held as the instance
  image's is: both base images (the Go compiler's and the final one) verified on the box, the build's
  provenance checked against the mirror's pins, and the image refused if a layer holds a setuid, setgid
  or capability file or if its CVE scan fails. A refused image is removed (section 6.2 says what a
  build you stopped can leave). One `build` runs at a time, and
  never beside a `deploy.sh` ([#5110](https://github.com/openzigs/onyourleft/issues/5110)): the second
  stops at once with a `FAIL` and changes nothing. It writes
  `OYL_RESTIC_IMAGE` into `.env`. A deploy does not rebuild it: `check.sh --inside` FAILs until `build`
  has run at the deployed commit, so a fix a deploy carries for restic reaches the backups.
- **When `build` prints `FAIL CVE scan`**, the image it built is not used and `.env` keeps the restic
  image it named before, so on a box whose backups already run they go on with that one; a box that has
  none yet has no off-box backup until this is fixed. The lines above the `FAIL` name each finding: the
  CVE, the package, the version installed and the version that fixes it.
  1. If they say `CVE001`, the scan did not run (`trivy` is missing, or could not fetch its database):
     fix that and run `build` again.
  2. If they say `CVE002`, there is nothing to change on the box, and nothing there skips the scan. The
     fix is a commit to the repository, then a new signed tag (section 6), a deploy, and `build` again:
     - `stdlib` is the Go compiler's: a newer `golang` image. `libc6`, or any other Debian package, is
       the base's: a newer `static` image. The project's owner runs `mirror-base-image.yml` on `main`
       with `dhi_images` (for example `golang:<version>-debian13-dev static:<date>-glibc-debian13`),
       and the pull request pins the references it prints in `restic/Dockerfile`.
     - a Go module (`golang.org/x/net`, for example) is restic's: a newer restic release that has the
       fix, or, until there is one, the module's exact version and checksums in `restic/Dockerfile`,
       where the ones there now say how they were verified.
     - for a CVE whose code the image never runs, a dated `not_affected` statement with the evidence, for
       that one package version, in a new `apps/instance/deploy/restic.vex.json` that `restic.sh`
       gives the scan with `--project-vex`, as `deploy.sh` gives it `instance.vex.json`. Never a
       looser gate.

  The repository scans this image as well, every day and on each change to it
  (`.github/workflows/scan-instance-image.yml`, the `restic` job), so look at that job before a deploy:
  if it is red on `main`, `build` will refuse on the box too.
- **`install-timers`** writes three systemd timers and enables them: `backup` every 6 hours (a quarter
  past), `forget` half an hour after each backup, and `check` on Sunday at 04:45. The image has no
  shell, so the schedule is the host's, not a loop in a container. Each run pings its own
  healthchecks.io check **on success only**, so a missed or failed run shows as a missed ping. It also
  writes a guard, `/usr/local/sbin/onyourleft-restic-guard`, which every timer runs first: it refuses to
  run the clone's `restic.sh` as root unless the clone, its `.git`, every folder from the clone down to
  the deploy folder, the scripts restic runs and `.env` are owned by root or by the clone's owner at
  install time, and no one else can write to them. `install-timers` runs it once itself, and its `FAIL`
  names each path it refused, as every deploy's `FAIL backup timers` does (section 6.2). A guard written
  before [#5115](https://github.com/openzigs/onyourleft/issues/5115) refuses the same things without
  naming them: run `install-timers` again to replace it.
- **A stopped backup service** is a `FAIL`, not a quiet copy of the same old data: `backup` refuses, and
  sends no ping, when the newest local snapshot is 7 hours old or more, and `check.sh --inside`'s age line
  checks the local snapshot as well as restic's. A local snapshot named 5 minutes or more ahead of the
  clock is a `FAIL` too (a name the backup service did not write, which would otherwise stay the newest);
  remove that folder. A name holding a newline is not a snapshot's name and is never copied.
- **A backup that restic could not finish** (exit 3: a file it could not read) is a `FAIL` with no ping,
  and the snapshot it left is never tagged complete. `check.sh --inside`, the restore drill and the
  retention read only the snapshots `restic.sh` tagged complete, so none of them takes that one for a
  backup. `forget` removes an untagged snapshot once it is over 6 hours old.
- **The retention** (`forget`, the one setting `RESTIC_KEEP_DAYS` in `restic.sh`; owner decision of
  2026-12-06): every snapshot of the last day, and the newest of each day for **7 days**, then
  `--prune` with `--max-unused 0` (restic's default of 5% would leave a partly-used pack, and the erased
  data in it, in the repository indefinitely; the cost is that each prune rewrites those packs). B2 then
  keeps each pruned file hidden for **21 days** (8.1) before it deletes it. So data erased from the
  instance is off the box for **at most 29 days and 18 hours**, inside the privacy policy's 30 days:

  | From the erasure | At most |
  | --- | --- |
  | until a newer local snapshot (without it) is the newest, the only one restic copies | 6 hours |
  | in the restic set: 7 days after the last restic snapshot holding it, then until the next backup and the forget after it | 7 days 12 hours |
  | hidden on B2, by the lifecycle rule | 21 days |
  | until B2's daily lifecycle run deletes it | 1 day |

  Two conditions, both of which show up as missed pings: restic counts the 7 days back from the
  **newest** snapshot, so the bound holds while backups run; and it holds while `forget` runs, every 6
  hours. A backup or a forget that stops is a missed ping: act on it within days, not weeks.
- **`check`** runs `restic check --read-data-subset=5%`: the repository's structure every week, and a
  random 5% of the data read back and checked each time. That is random, not a rotation: after a
  quarter about half the data has been read at least once, after a year about 93%, and some of it not
  even then.

Every line `restic.sh` prints is `PASS` or `FAIL`; restic's own output goes to the journal
(`journalctl -u onyourleft-restic-backup`), which stays on the box.

### 8.4 Recover files a stolen key hid or overwrote

A key without `deleteFiles` can still **hide** files, which makes restic's repository look as if they
were gone, and it can **upload over** a file: a new version under the same name, which makes the good
version no longer the current one. B2 keeps a hidden or superseded version for 21 days (8.1), so **act
within 21 days**. With the account's master key, on your own computer:

1. Delete the key that may be stolen (`b2 key delete`), make a new one as in 8.1, and put it in
   `secrets-restic/b2-credentials`. Rotate the restic password too if the box itself was reached.
2. List every version in the bucket: `b2 ls --recursive --versions` on the bucket.
3. **Hidden files**: the entries whose action is `hide`. Un-hide each: `b2 file unhide` on the bucket
   and the file's name. This removes the hide marker, and the file is current again.
4. **Overwritten files**: restic never writes a file name twice (each name is the hash of what it
   holds), so a name with more than one `upload` version was overwritten. Delete the newer version, by
   its file ID (`b2 rm` or `b2 delete-file-version`, as the tool's `--help` names it), which needs the
   master key, and the older, good version is current again.
5. Run `restic.sh check`, then list the snapshots and see the history is back.

**Rehearse it once** on a scratch file in the bucket: upload one, hide it with the box's key, un-hide
it; then upload a second version over it with the box's key and delete that version with the master
key. Record `PASS` and how long each took in the pull request that sets the box up.

**For the owner: the detection window is longer than the recovery window.** Someone with root on the box
holds the restic password, the box's key and all three ping URLs. They can hide or overwrite every file
and keep every ping green, and `check.sh --inside` runs on the box they control. The only check they do
not control is the restore drill, which is monthly: an attack the day after a drill is found up to about
31 days later, and B2 deletes what it hid or replaced after 21. So, as things stand, **such an attack can
be found too late to undo**. The provider's disk backup and the riders' own devices (the device is
canonical) bound what that costs. Ways to close the gap, each the owner's choice: a weekly read-only
look from your own computer with the drill's key (`restic snapshots --no-lock` with `secrets-restic/`
as for the drill: the newest complete snapshot is recent, and the count has not dropped), which finds
it within 7 days; a fortnightly drill; or a longer hide window, which the privacy policy's 30 days does
not leave room for.

### 8.5 The restore drill, monthly

`apps/instance/deploy/vps/restore-drill.sh` restores the latest snapshot on a **throwaway local Docker
host** (your own computer, never the box), starts the instance on it, and signs in as a dedicated
**drill athlete** to read its synced rides back. Then it opens a room on the restored instance and
seats two clients in it, the drill athlete and a **second drill athlete**, so a restore is proven to
give working rooms and not only a readable database (#3862). Afterwards it removes the restored data
and the Docker volumes, **whatever happened**, and checks they are gone.

**Once, the two drill athletes.** On your own computer, from a clone at the tag the box runs, make
their keys and keep both files off the repository and off the box (after `pnpm install` in the clone,
on Node 26). Keep them in a folder of their own, kept as `secrets-restic/` is: on an encrypted disk,
outside every sync folder and excluded from backup (`tmutil addexclusion` on the folder on a Mac, a
`CACHEDIR.TAG` in it on Linux). The drill checks that folder, and refuses a key named by a relative
path (#3885). A key lost with the computer is replaced by making and enrolling a new drill athlete.

```bash
mkdir -m 700 ~/drill-keys && tmutil addexclusion ~/drill-keys   # on Linux: a CACHEDIR.TAG instead
node apps/instance/src/operator/drill.ts keygen ~/drill-keys/drill-athlete.pem
node apps/instance/src/operator/drill.ts keygen ~/drill-keys/drill-second-athlete.pem
```

Send an invite for each, and enroll each athlete on the instance with its key, its invite code on
standard input. Each signs in and syncs one synthetic ride, placed at 0 °N 0 °E:

```bash
node apps/instance/src/operator/drill.ts enroll --url https://<host> --origin https://<host> \
  --key ~/drill-keys/drill-athlete.pem --email <an address of yours> < <file holding the first invite code>
node apps/instance/src/operator/drill.ts enroll --url https://<host> --origin https://<host> \
  --key ~/drill-keys/drill-second-athlete.pem --email <another address of yours> < <file holding the second invite code>
```

With `OYL_INSTANCE_USERNAMES=required` (5.5 step 7) the hosted sign-up asks every new rider for a
username, an address, 18+ and the health-data consent, and `enroll` gives them for its athlete
([#3951](https://github.com/openzigs/onyourleft/issues/3951)): a username of its own (`drill-` and ten
random characters), the address you give with `--email`, and both confirmations, which are yours to
give for a synthetic athlete of your own. So a drill athlete enrolls on the hosted box with `required`
on, and a lost one is replaced without turning it off. Without `required`, `--email` is not sent and may
be left out; with it and no `--email`, `enroll` stops before it signs anything up.

With `required` the instance also keeps nothing an athlete syncs until its address is confirmed
([#3910](https://github.com/openzigs/onyourleft/issues/3910)), so the first `enroll` signs the athlete
up and stops with `FAIL`, saying so. The instance mails that address a confirmation code: give it to
`confirm`, then run the same `enroll` again, which signs in as the athlete it already is and syncs the
ride. An address is one account's recovery address, so give each drill athlete an address of its own
that no other account here holds (a `+` alias of yours, where your mail takes one). A confirmed
address recovers its drill athlete after a week, so give only addresses you alone read.

```bash
node apps/instance/src/operator/drill.ts confirm --url https://<host> --origin https://<host> \
  --key ~/drill-keys/drill-athlete.pem < <file holding the code mailed to the first address>
```

`enroll` and `confirm` are the only commands you run against the box. `room` refuses any origin but the restored
instance's own, so it cannot open a room on the live instance (#3885).

**Each month:**

1. On the drill machine: an **encrypted disk** (FileVault on that volume on a Mac, dm-crypt under the
   disk on Linux) and a work directory **outside every sync folder** (iCloud, Dropbox, OneDrive and the
   like; on a Mac, not under `Desktop` or `Documents`) and **excluded from backup** (`tmutil
   addexclusion` on a Mac, a `CACHEDIR.TAG` in it on Linux). The drill checks all of it first and stops
   with `FAIL` if any is untrue: the restore holds every rider's data. It checks Docker's data root too,
   where the restored volume is written (on Linux `docker info`'s `DockerRootDir`; on a Mac, Docker
   Desktop's disk image is under the home folder, so the home folder's volume: if you moved the disk
   image, put it on an encrypted volume too).
2. Build the two images from the tag the box runs (`apps/instance/Dockerfile` and
   `apps/instance/deploy/vps/restic/Dockerfile`).
3. `secrets-restic/` beside the script on the drill machine, with the **drill's read-only key** (8.1),
   never the box's, plus `ping-drill`, the drill's own healthchecks.io ping URL. The drill checks that
   folder as it checks the work directory: so the clone, or at least that folder, must be on an
   encrypted disk, outside every sync folder and excluded from backup (`tmutil addexclusion` on the
   folder on a Mac, a `CACHEDIR.TAG` in it on Linux). **Remove the folder when the drill ends**; the
   password manager holds what is in it between drills.
4. Run it:

   ```bash
   OYL_DRILL_WORK_DIR=<work dir> OYL_DRILL_KEY_FILE=~/drill-keys/drill-athlete.pem \
     OYL_DRILL_SECOND_KEY_FILE=~/drill-keys/drill-second-athlete.pem \
     OYL_INSTANCE_IMAGE=<instance image> OYL_RESTIC_IMAGE=<restic image> \
     bash apps/instance/deploy/vps/restore-drill.sh
   ```

In order, one line each: the hygiene checks (the keys' folder among them); restic restores the latest snapshot tagged complete; `cli.ts restore`
and `verify`; the instance starts on the restored data and makes its own keys (the box's secret is
never on the drill machine, so the restored keys cannot be opened, and that is the point); the drill
athlete signs in and reads back every synced ride, record and file; the drill athlete opens a sealed
group ride on a synthetic route at 0 °N 0 °E, the second joins it by its code, a client of each is
seated on a room socket with a ticket the instance issued and the room's welcome, both leave, and the
drill waits until the room is over and its route is no longer served (a group ride closes a minute
after its last rider leaves, so this line takes a minute or so; each client run is bounded at ten
minutes, and a room that fails is left for the wipe to remove); the timings; the drill's check is
pinged. Then the wipe line: the restored data, the containers and both drill projects' volumes are
gone. If the wipe line is `FAIL`, remove what it names by hand (`docker volume ls` with the project
label `onyourleft-drill` or `onyourleft-drill-restic`) before you do anything else.

The drill prints `PASS`/`FAIL` lines and timings and nothing else. **Those lines are the evidence**:
quote them, and nothing else, in a pull request or an issue.

## 9. Runbooks and the go/no-go list

[`vps-runbooks.md`](vps-runbooks.md) holds what you need once the box runs:

- **Secrets rotation** (section 1): every secret, where it lives, how to rotate it and what stops working
  meanwhile. `apps/instance/deploy/vps/runbooks.test.sh` fails if a secret file the deploy reads is missing
  from it.
- **An incident** (section 2): stop Caddy, image the disk, rotate every secret, restore to a new box,
  notify.
- **The egress allow-list** (section 3): every destination the box sends to, by role, beside the alert on
  how much it sends.
- **The go/no-go list** (section 4): what must `PASS` before the first rider is invited, ending with every
  agent's access revoked and no agent session on the box from then on.

## 10. Quantum-safe transport

Recorded traffic can be decrypted later, once a large enough quantum computer exists ("harvest now,
decrypt later"). The defence is **hybrid post-quantum key exchange**: a classical X25519 exchange and a
post-quantum ML-KEM-768 (or Streamlined NTRU Prime) one together, so the session key is safe if either
holds ([#3902](https://github.com/openzigs/onyourleft/issues/3902)). Each link that carries rider data
is pinned and checked, never left to a default.

### 10.1 Riders to the box: TLS

The Caddyfile names its TLS key-exchange groups: `x25519mlkem768` first, then `x25519` for devices that
offer nothing better. **Nothing else is accepted**: a client that offers neither, such as one with
P-256 alone, is refused. Every browser and WebView the app runs in offers X25519. `check.sh
--outside` proves the hybrid group is negotiated (section 4.1). Which devices get it:

| Client | Hybrid (X25519MLKEM768) | Older versions |
| --- | --- | --- |
| Android app (the system WebView, which is Chromium) | WebView 131 and later. It updates from the Play Store, apart from the OS | X25519 |
| iOS and iPadOS app (WKWebView) | iOS and iPadOS 26 and later, for the system's TLS | X25519 |
| Chrome, Edge and other Chromium browsers | 131 and later | X25519 |
| Firefox | 132 and later on desktop, 145 and later on Android | X25519 |
| Safari | 26 and later (macOS Tahoe 26, iOS 26) | X25519 |

These versions are the vendors' own release notes as of 2026-12-07. Older devices fall back to X25519:
they still get forward secrecy, but not protection from a future quantum computer.

### 10.2 You to the box: SSH

`bootstrap.sh` sets sshd's `KexAlgorithms` to the hybrid exchanges this OpenSSH knows and nothing else:
`mlkem768x25519-sha256` (OpenSSH 9.9 and later) and `sntrup761x25519-sha512`, under both its names.
**Ubuntu 24.04's OpenSSH 9.6p1 knows only `sntrup761x25519-sha512@openssh.com`**, so that is what the box
offers until a newer OpenSSH arrives (checked against 24.04's `openssh-server` package on 2026-12-07).
Bootstrap writes only names `ssh -Q kex` lists, since sshd will not start with a name it does not know,
and it fails with nothing changed when the list holds none. `check.sh --inside` fails if sshd
offers anything else, for example a provider's drop-in read before bootstrap's. A box with no `ssh`
client cannot list them, and bootstrap says that, with nothing changed
([#3919](https://github.com/openzigs/onyourleft/issues/3919)).

**Which SSH clients work.** On Ubuntu 24.04 the only key exchange the box offers is
`sntrup761x25519-sha512@openssh.com`, so **your SSH client needs OpenSSH 8.5 or later**: current macOS,
current Linux distributions, and Windows 11's built-in OpenSSH qualify. These do **not** offer it, and
cannot log in:

- **Windows 10's built-in OpenSSH** (8.1). Install a current Win32-OpenSSH release, or use WSL.
- Clients that are not OpenSSH and lack the exchange: tools built on Go's `x/crypto/ssh`, Python's
  `paramiko`, and `libssh2`-based apps, which include many phone SSH apps. Check a client's key
  exchange list for `sntrup761x25519-sha512@openssh.com` (or `mlkem768x25519-sha256`, once the box
  offers it) before you depend on it.

**Before you re-run `bootstrap.sh` on a box that does not have this yet**, prove that your own client
will still get in. From the admin computer:

```bash
ssh -o KexAlgorithms=sntrup761x25519-sha512@openssh.com <ops user>@<the box's tailnet name> true
```

It must exit with no error. That proves your client offers the one exchange the box will accept. Run it
again with the client of every other device you log in with. Then check that `bootstrap.sh`'s last run
printed `PASS break-glass password set`. Keep your session open while you re-run bootstrap, and log in
from a second terminal before you close the first one: a restart keeps open sessions. **If the second
login fails**, do not close the first session. Without one, use the provider's web console, log in as
the ops user with the break-glass password, and remove the `KexAlgorithms` line from
`/etc/ssh/sshd_config.d/10-onyourleft.conf`. Restart `ssh.service`, then upgrade your client before
you run bootstrap again.

The tailnet underneath is **classical**. WireGuard and Tailscale's control protocol agree their keys with
Curve25519 (Noise), with no post-quantum exchange. Admin SSH runs inside the tailnet, so a recording
of tailnet traffic holds SSH sessions that are themselves post-quantum hybrid.

### 10.3 The box to others

The clients in the containers offer hybrid key exchange by default. The instance runs Node 26, whose bundled
OpenSSL 3.5 offers `X25519MLKEM768` first. restic and Alloy are built with Go 1.27, and Caddy with a Go
that offers it too. The host's own `curl`, `apt` and `git` use Ubuntu 24.04's OpenSSL 3.0 or GnuTLS,
which have no ML-KEM. Whether a link is hybrid also depends on the far end, so the egress allow-list
([`vps-runbooks.md`](vps-runbooks.md) section 3) records each destination as measured. The links
that carry rider data are the mail provider (recovery codes) and the AI model provider (ride data).
Both accept `X25519MLKEM768`, which Node offers first, so both links are hybrid. The backup's B2 endpoints answered with
X25519 alone, but restic encrypts every snapshot before it leaves the box, with symmetric keys, so a
recording of that link holds restic's ciphertext and nothing readable.

To measure a destination again, offer only the hybrid group from an OpenSSL 3.5 or later, and print
the one line that names the group:

```bash
openssl s_client -connect <destination>:443 -servername <destination> -tls1_3 \
  -groups X25519MLKEM768 < /dev/null 2> /dev/null | grep 'Negotiated TLS1.3 group'
```

`Negotiated TLS1.3 group: X25519MLKEM768` is hybrid. Anything else, or a refused handshake, means the
far end offers classical key exchange only. For SMTP submission on 587, add `-starttls smtp`.
