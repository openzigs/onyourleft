# Running the instance on a VPS

This guide sets up a plain Ubuntu LTS virtual server for an instance that riders reach over the public
internet, with TLS on the box itself ([#3507](https://github.com/openzigs/onyourleft/issues/3507)). It
is written for any self-hoster, and it names no provider and no host: wherever a value is yours, it says
`<host>`, `<ops user>` or `<box address>`.

This first section covers the accounts and the host: hardening the accounts before you create any, the
bootstrap that hardens the box, and the checklist that proves it. The compose file, backups and
alerting come in later sections.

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
  SSH public key in `~/.ssh/authorized_keys` and membership of the `sudo` group. The bootstrap creates
  no user and touches no key.
- A **Tailscale** account (the free Personal plan is enough) and Tailscale on the computer you work
  from. After the bootstrap, SSH to the box works **only over the tailnet**. A tailnet node's key
  **expires** by default, and when the box's key expires it drops off the tailnet and SSH is gone until
  you use the console. Once the box has joined, turn key expiry off for it in the Tailscale admin
  console, or put the expiry date in your calendar.
- The provider's **web console** for the box. It is your break-glass route if the tailnet is ever down.
- A checkout of this repository on the box (`git clone`), so you have `apps/instance/deploy/vps/`.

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
- turns off core dumps and swap, and the services listed in the script that a server does not need;
- hardens sshd: keys only, no root login, only the ops user;
- sets up ufw for IPv4 and IPv6 (it stops if `/etc/default/ufw` does not say `IPV6=yes`): deny
  incoming, allow 80/tcp and 443/tcp, allow 22/tcp **only on the tailnet**, logging off. It compares
  rules by what they mean, not by how ufw words them, and never deletes the tailnet SSH rule;
- turns off Tailscale SSH (SSH is OpenSSH, over the tailnet).

### 3.1 The first run

1. Log in to the box as the ops user, the way the provider gives you (public SSH).
2. **Break-glass password first.** In the provider's web console, set a long random password on the
   ops user (`sudo passwd <ops user>`), and keep it in your password manager. SSH password login stays
   off: the password is only for the console. The bootstrap checks that a password is set, never reads
   it, and **does not close public port 22 without it**: the console is your way in if the tailnet ever
   fails.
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

## 4. Run the checklist

`apps/instance/deploy/vps/check.sh` checks the box from both sides. Every line is `PASS` or `FAIL`, it
exits non-zero on any `FAIL`, and it prints no address, tailnet name, version or secret. A `FAIL` names
where to look (a file, a container), never what it found.

### 4.1 From outside the box

Run it on your own computer, **from a network with IPv6** (a scan from one without sees every IPv6
port as closed). Before the IPv6 scan it connects to the validating resolver's name over IPv6, and if
that fails both IPv6 scan lines are `FAIL ... no IPv6 route from here`, never `PASS`. It needs `dig`, `nc` and `curl`. Give it the box's addresses in your shell for the
run, never in a file you commit:

```bash
OYL_VPS_EXPECT_IPV4=<box address> OYL_VPS_EXPECT_IPV6=<box IPv6 address> \
  bash apps/instance/deploy/vps/check.sh --outside <host>
```

It checks that:

- the A and AAAA records name the box, and neither is in Cloudflare's ranges (the record is DNS only,
  never proxied: TLS ends on the box);
- a TCP scan over IPv4 and IPv6 finds port 22 closed and nothing but 80 and 443 answering;
- the CAA record pins your ACME account (`accounturi`) and the validation methods
  (`validationmethods`);
- a validating resolver sets the DNSSEC AD flag on the answer (`OYL_VPS_VALIDATING_RESOLVER`, default
  `one.one.one.one`).

### 4.2 On the box

Log in over the tailnet and run:

```bash
sudo bash apps/instance/deploy/vps/check.sh --inside
```

It checks ufw (deny incoming, logging off, only the three rules, and each of them for IPv6 too with
`IPV6=yes`), sshd (no password or root login, listening on the tailnet only), Tailscale SSH off, that
nothing listens publicly except 80 and 443, unattended upgrades (all three origins, a run in the last
two days), core dumps and swap off, Docker's log driver, IPv6 and loopback default for published ports,
and that **no public address** is in `/var/log` (the binary login records included), the journal or
any container's logs. The tailnet's own range, the box's own addresses, its gateway and resolvers, and
the time servers it asked (in the journal and `/var/log` only) are not a rider's, and are left out.

Expect the journal line to `FAIL` on the first real run: `tailscaled` writes the public endpoints of
tailnet peers (your own computer's address) to the journal as a matter of course. That is the gate
working, and the checklist has no exclusion for it on purpose. The answer is to make `tailscaled` write
less, not to skip its lines.

### 4.3 Evidence in a pull request

Quote the `PASS`/`FAIL` lines and how long the run took, and nothing else: no raw command output, no
addresses, no tailnet or machine names, no versions, no console screenshots. The checklist's output is
written to be safe to quote; anything you add by hand is not checked.
