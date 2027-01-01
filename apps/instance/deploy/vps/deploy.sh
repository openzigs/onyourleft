#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# deploy.sh -- the hosted box's deploy: only an owner-signed tag (#3730, epic #3507).
#
#   sudo -g docker bash apps/instance/deploy/vps/deploy.sh hosted-v1.2.3   # deploy a signed tag
#   sudo -g docker bash apps/instance/deploy/vps/deploy.sh --rollback      # back to the previous image
#   ... --interrupt-rides                                      # with either: see step 5
#
# Run on the box, by the owner, over the tailnet, from the box's own clone of
# the repository. No workflow calls it and no workflow holds anything it needs
# (deploy.test.sh asserts that of .github/workflows/).
#
# `sudo -g docker` (#3866): the ops user is not in the `docker` group, which
# is root without a password (bootstrap.sh refuses it), so it runs this one
# command with that group, as smoke.sh does. It keeps the caller's uid, so the
# clone and the gpg keyring stay the ops user's. Before anything else it
# checks, with a FAIL line each, that .env gives a value to every variable
# compose.yaml requires (a box whose .env predates a new one, such as #3840's
# OYL_ALLOY_REMOTE_WRITE_*, would otherwise fail at its first `compose ps`
# with a message about rides), and that Docker can be reached at all. Then it
# asks Compose itself (`docker compose config -q`), which reads .env as no
# hand-written reader quite does, and is the check that decides; its message
# is never printed, as it may quote .env, only a required name it reports.
#
# A deploy, not a rollback, also refuses there the security.txt settings
# (OYL_INSTANCE_SECURITY_CONTACT and _EXPIRES, from the environment or .env,
# as Compose reads them) that the instance refuses at start (#3899): one
# without the other, a contact that is not an https: URL or a mailto:
# address, an Expires that is not an RFC 3339 time or is more than a year
# ahead. Each would otherwise fail /ready minutes later and set off the
# rollback. And an Expires that has passed or is VPS_SECURITY_TXT_MIN_DAYS
# (lib.sh: 30) days away or less (#3882): the instance answers 404 for the
# file once it has passed, so a deploy is where it is renewed. Before the
# lock, so nothing was changed; the setting and where its value came from,
# never the value. Neither set is no file, and nothing to check. A rollback
# does not ask: it is the way back from a bad deploy, and must not wait on a
# renewal.
#
# What a deploy does, in order. Each step prints one PASS or FAIL line, and the
# first FAIL stops it with a non-zero exit. Nothing is built before step 2 has
# passed, and nothing is stopped before step 5 has.
#
#   1. Reads the trust anchor: the owner's release-signing key's FINGERPRINT,
#      committed beside this file in release-key-fingerprint.txt, and read from
#      the copy that is running now -- the one the last verified tag brought.
#   2. Refuses any tag but a hosted deploy's: hosted-v<major>.<minor>.<patch>
#      (an optional -suffix, no leading zeros, at most 128 characters). A v*
#      tag is a product release -- the app and the self-hosters' image, which
#      release.yml and instance-image.yml build -- and is never deployed here.
#      Then fetches the tag and `main` from origin and refuses, with a FAIL:
#        * a lightweight tag (no tag object, so nothing signed);
#        * an annotated tag with no signature;
#        * a tag whose signature is not good, or is good but made by any key
#          other than the pinned one (the keyring may hold others: the
#          fingerprint is what decides, not the keyring);
#        * a tag that does not point at a commit, or whose commit is not
#          reachable from `main`.
#      There is NO flag, variable or fallback that skips this step.
#      A deploy only goes forward (#3867): a verified tag whose commit is not
#      a descendant of the one .deployed records is refused, whether it is
#      older, on another branch, or merge-base cannot tell. A superseded tag
#      object put back under its old name is refused when its commit is
#      behind the one running; at or ahead of it, nothing here tells it from
#      the tag that replaced it, so a pushed hosted tag name is never signed
#      again. --rollback is the way back.
#      A verified tag whose commit `.deployed` already records as deployed is
#      not built again, and `.deployed` is left as it is, so a second run of
#      the same tag (a retry after a dropped connection) cannot make the deploy
#      its own rollback target. `.deployed` is written before the last steps of
#      7, so a retry runs them again instead (#3864): it checks the recorded
#      commit out (refusing a recorded image that is not the one built from
#      it, #3869), starts the recorded image only if it does not answer
#      /ready, after step 5's rides check (#3869), starts the backup service and Caddy, reloads Caddy's config and
#      starts Alloy, all of which leave a stack that is already up as it is
#      (Alloy is recreated when its config may differ from the one it read:
#      step 7). It prints PASS only when every one of them passed.
#   3. Checks the verified commit out (detached; the tree must be clean, and
#      git may take no attributes from outside it: #3961, #3963), proves the files
#      checked out are its tree by hashing them again (#3921), and that each
#      is the signed bytes as they are on disk, with no conversion git would
#      make on the way in (#3961), so the compose file, the Caddyfile and the
#      Dockerfile are the tag's, and
#      checks .env again against the tag's compose file, and asks Compose
#      again. From
#      here until the new image is up, any FAIL checks the commit that is
#      running out again (the one .deployed records; with none, where the
#      clone was), so a refused deploy leaves the clone as it found it.
#   4. Writes the verified commit's tree, with `git archive`, into a fresh
#      directory, proves that directory is the tree as step 3 proves the
#      checkout (#3963), and builds from it: the build context is the signed
#      tree and nothing else, never the clone, so no file git does not track
#      is in it, whatever the builder or the .dockerignore.
#      Verifies the Docker Hardened Image the Dockerfile's final stage is built
#      on and keeps its VEX document (scripts/verify-dhi-image.sh), builds the
#      image from the tagged commit, and REFUSES TO START IT when any layer
#      holds an env file, a secret, or a setuid, setgid or capability file
#      (scripts/check-image-layers.sh, #4159: what the project VEX statement
#      for libc6 rests on), or when its CVE scan fails
#      (scripts/scan-image-cves.sh: a critical or high CVE with a fix
#      that neither that document nor the project's own,
#      apps/instance/deploy/instance.vex.json, marks not_affected).
#   5. Reads how many rooms are running and riders seated from the running
#      instance's /metrics, inside its container. An interrupted race does not
#      resume, and a group ride survives a restart only if its riders are
#      back inside the rejoin window, so with any room running it stops and
#      says so, in counts only. `--interrupt-rides` is the one way past this,
#      for a security fix that cannot wait. A running instance whose counts
#      cannot be read, and a `docker compose ps` that fails, are treated as
#      rides on the box. These reads, and step 6's snapshot, use the compose
#      file of the commit that is running, saved before step 3's checkout,
#      never the new tag's.
#   6. Takes a snapshot of the data into OYL_BACKUP_DIR/pre-deploy, with the
#      previous image, before anything changes (the last three are kept here;
#      restic.sh backup removes one VPS_PRE_DEPLOY_KEEP_DAYS days old, lib.sh,
#      #3980): whenever a previous image is
#      recorded, whatever `ps` said (an instance stopped by hand still has
#      data the migration will move on). A `ps` that failed with no image
#      recorded leaves nothing to take it with, and is refused, even with
#      --interrupt-rides.
#   7. Brings the stack up on the new image: compose runs `migrate` to
#      completion first, then the instance, which must answer /ready within
#      OYL_DEPLOY_READY_SECONDS (default 120). If it does not, it rolls back by
#      itself and exits 1; with no previous image to go back to (a first
#      deploy), it stops the new one (#3869). Then the backup service and Caddy, and Caddy's
#      config is RELOADED, never restarted, so a Caddyfile change keeps every
#      open socket. Then Alloy (#3866): started, which brings up a new image
#      or a stopped container, and RECREATED when its config folder, alloy/,
#      differs between the commit whose config it read and this one, because
#      Compose does not see a change inside a mounted folder. Never a SIGHUP:
#      `docker kill -s` marks the container stopped by hand, whatever the
#      signal, and `restart: unless-stopped` then leaves it down after a
#      reboot. With no secrets-alloy/ yet (alerting.sh makes it, after the
#      first deploy) Alloy is not started, and the PASS line says so.
#   8. Records the deployed tag, commit and image, and the previous ones and
#      the snapshot, in `.deployed` beside this file (git ignores it), and
#      prints how long the deploy took.
#
# As soon as an image is up and recorded, by a deploy, a rollback or a tag
# deployed again, two more things are done (after_release, #5115), and a FAIL
# in either does not stop the rest: the release stays up, the backup service,
# Caddy and Alloy are still started, and the run ends with a FAIL and a
# non-zero exit.
#   * `.env` is made to name that image (OYL_INSTANCE_IMAGE), so a
#     `docker compose up` typed by hand starts what runs and not an older one.
#   * Where the off-box backup's timers are installed, the guard they run
#     first (restic.sh install-timers) is run here, and a clone it would
#     refuse is a FAIL now, not a missed ping hours later. A deploy leaves what
#     it checks as it takes it: under `sudo -g docker` a checkout's new files
#     are the docker group's, so this script's umask never gives a group or
#     others write, whatever the caller's, and it takes away that group's write
#     where an earlier run left it. Any other write, others' or another
#     group's, is not a deploy's doing: it is left, and is a FAIL that names
#     the path, on a box without the timers too.
#
# One run at a time: a deploy or a rollback holds an flock(1) lock on
# .deployed.lock beside this file (git ignores it; made owner-only, and made
# so again if an earlier run left it otherwise, #3869), and a
# second run that finds it held stops at once with a FAIL. restic.sh build holds
# the same lock (#5110), so neither runs under the other. The kernel drops
# the lock when the run ends, however it ends. The lock is fd 9, and no git,
# docker or step-4 script is given it, so nothing they leave running (git's
# background gc, say) holds it after this run ends.
#
# --rollback returns to the previous image (and the previous tag's checkout),
# Alloy with it as in step 7, with the pre-deploy snapshot restored first, because the new build's
# migrations may have moved the database on. It does not take .deployed's
# word for where that is: it verifies the previous tag again, from the clone
# and without a fetch (a rollback cannot wait on origin), as step 2 does, and
# refuses unless the tag points at the previous commit and the previous image
# is the one built from it. It checks what .deployed says before using it
# (#3869): the snapshot must be a snapshot's name in the pre-deploy folder,
# never a path, and (#3980) still in that folder when the folder can be read:
# restic.sh removes one VPS_PRE_DEPLOY_KEEP_DAYS days after it was taken, and
# a rollback that found it gone would fail after the instance had stopped. One
# whose name says it is within a day of that (VPS_PRE_DEPLOY_ROLLBACK_DAYS,
# #3998) is refused too, whether or not it is still there (#3986): the backup
# timer could remove it mid-restore.
# After a release-key change (a tag signed by the old key that
# pins a new one), the previous tag no longer verifies against the running
# tree's key and the rollback is refused, by design: a key change usually
# means the old key may be compromised. docs/self-hosting/vps.md section 6.3
# says how to go back across one by hand.
#
# A FAIL in --rollback's checkout (step 3's checks of the previous commit)
# leaves the clone on that previous commit, not on the one that is running:
# step 3's restore covers a deploy only (#3961). Nothing was stopped, so the
# stack is as it was. A same-tag retry checks out the commit already
# recorded, so its FAIL leaves the clone where it should be. Either way a
# FAIL from the tree proof means the clone cannot be trusted: clone the
# repository again (docs/self-hosting/vps.md section 6.2).
#
# The no-tag rollback: an image that was running before deploy.sh first ran
# came from no tag, so .deployed records it as the previous image with no
# previous tag or commit. Going back to it checks only that the image is still
# on the box: there is no signature, no commit and no checkout, and the line
# says so. Once this box has recorded a previous tag (`tagged=1` in .deployed,
# where any value but an empty one counts, kept by every later write), a
# previous image with no tag cannot come from a
# deploy, so it is refused, by a rollback and by a deploy (whose own rollback
# it would be). It stops on running rooms
# as step 5 does, with the same --interrupt-rides. It prints how long it took.
# Once the previous image is up it is recorded in .deployed, before Caddy and
# Alloy, so a FAIL in those leaves a record of what runs: a second --rollback
# then has no previous image and restores nothing, and the tag it went back to,
# deployed again, finishes the last steps.
#
# Needs git, gpg (with the owner's PUBLIC key imported), flock (util-linux), tar, Docker with Compose
# and BuildKit (docker-buildx-plugin, which bootstrap.sh installs),
# and what steps 4's scripts need: cosign, regctl, trivy, jq, python3 and
# zstd. A filled-in `.env` and the `secrets/` folder beside compose.yaml
# (docs/self-hosting/vps.md).
#
# Prints PASS/FAIL lines on stdout and nothing else there: no tag, commit,
# fingerprint, address or count of anything but rooms and riders. Progress
# goes to stderr.

set -uo pipefail

# No replace refs (#3869): a refs/replace/<id> in the clone would put another
# commit's tree, or another history, under an id this script verified, for the
# checkout and for the reachable-from-main check alike. Exported, so every git
# below, and every script it starts, reads objects as they are.
export GIT_NO_REPLACE_OBJECTS=1
# No grafts either (#3869): a .git/info/grafts line gives a commit parents it
# does not have, which would make an off-main commit look reachable from main.
# /dev/null is an empty graft file.
export GIT_GRAFT_FILE=/dev/null
# No configuration that runs code (#3898). The clone's .git/config is the
# ops user's to write, and git reads it on every call: a gpg.program there
# that printed GOODSIG and VALIDSIG with the pinned fingerprint passed the
# signature check for a tag another key signed. So no system or global file,
# and these settings over the clone's own, for every git below and every
# script it starts: GIT_CONFIG_COUNT is the command line's scope, read after
# every file, so it wins over them, includes too. Each pins one thing:
#   the verifier: OpenPGP's is the gpg on PATH, and the X.509 and SSH ones
#     are `false`, so a tag signed in either format never verifies;
#   no hook (post-checkout, reference-transaction) and no fsmonitor;
#   no credential helper, askpass program or ssh command from the clone's
#     config (GIT_SSH_COMMAND and GIT_ASKPASS, from the operator's own
#     shell, still win, as they should);
#   no submodule recursion;
#   no sparse checkout: an info/sparse-checkout file left the Dockerfile
#     out of the checkout, and the build read none;
#   no commit-graph: an edited objects/info/commit-graph gives a commit
#     parents it does not have, as a graft would, and made an off-main
#     commit read as on main;
#   no end-of-line conversion from the clone's config (#3961): with
#     core.autocrlf true, a file written with CRLF where the signed one has
#     LF read as the signed one to the status check and the tree proof;
#   core.fileMode and core.symlinks true, as Linux has them (#3961): with
#     fileMode false the tree proof hashed every executable file as 644 and
#     refused every deploy, and with symlinks false a link is checked out as
#     a file, which the proof then refuses;
#   no user-level attributes file (#3963): core.attributesFile, when unset,
#     is $XDG_CONFIG_HOME/git/attributes, and a `text eol=crlf` there was
#     applied at the checkout; /dev/null is an empty one;
#   tar.umask as git's default, 0002 (#3963): the build context is a
#     `git archive`, and a mask from the clone's config would change the
#     modes of the files the image is built from.
# And no attributes from outside the tree by the environment either (#3963):
# GIT_ATTR_NOSYSTEM=1 skips the system attributes file, and GIT_ATTR_SOURCE
# (which reads them from a tree it names, in place of the working tree) is
# unset.
# And no pager: GIT_PAGER=cat beats a pager.<cmd> in the clone's config,
# which git starts when stdout is a terminal (core.pager alone would not
# beat it). GIT_CONFIG_PARAMETERS is unset: it is the command line's scope
# too, read after the pairs below, so it would win over them. So is
# GIT_TEST_COMMIT_GRAPH, which makes git read the commit-graph whatever
# core.commitGraph says.
# No transport but https, ssh and a local path: GIT_ALLOW_PROTOCOL, which
# git reads in place of every protocol.* key. A protocol.allow pin alone
# lost to the clone's own protocol.<name>.allow (the more specific key):
# with protocol.ext.allow, an ext:: origin, an insteadOf to one or a
# remote's vcs=ext ran a program at every fetch, as did a git:// origin
# through core.gitProxy. Exported here, it also replaces the operator's own.
# A filter, an include, a remote's upload-pack or receive-pack program,
# core.alternateRefsCommand, gc.recentObjectsHook, any protocol.* key
# (which GIT_ALLOW_PROTOCOL already overrides) or any alias in the clone's config (.git/config and the
# worktree's config.worktree) is refused in the preflight (unsafe_clone_config): a
# filter's and an include's names are the clone's own, and git takes the
# FIRST upload-pack it reads, not the last, so no setting here can override
# them.
pin_git_config() {
  local pairs=(
    gpg.program gpg gpg.openpgp.program gpg gpg.format openpgp
    gpg.x509.program false gpg.ssh.program false
    core.hooksPath /dev/null core.fsmonitor false
    credential.helper '' core.askPass false core.sshCommand ssh
    submodule.recurse false fetch.recurseSubmodules false
    core.commitGraph false core.sparseCheckout false
    core.autocrlf false core.fileMode true core.symlinks true
    core.attributesFile /dev/null tar.umask 0002
  )
  local i=0
  while [ "$((i * 2))" -lt "${#pairs[@]}" ]; do
    export "GIT_CONFIG_KEY_${i}=${pairs[$((i * 2))]}" "GIT_CONFIG_VALUE_${i}=${pairs[$((i * 2 + 1))]}"
    i=$((i + 1))
  done
  unset GIT_CONFIG_PARAMETERS GIT_TEST_COMMIT_GRAPH GIT_ATTR_SOURCE
  export GIT_CONFIG_COUNT="${i}" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_PAGER=cat
  export GIT_ATTR_NOSYSTEM=1
  export GIT_ALLOW_PROTOCOL=https:ssh:file
}
pin_git_config

# Everything is in functions and the last line calls main: step 3 checks a new
# commit out, which may rewrite this very file, and bash reads a script as it
# runs it. A function's body is read whole before it runs.

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Read whole now, before step 3's checkout can change it: vps_iso_epoch,
# VPS_SECURITY_TXT_MIN_DAYS and the security.txt checks (#3882, #3899).
# shellcheck source=apps/instance/deploy/vps/lib.sh
. "${HERE}/lib.sh"
STATE="${HERE}/.deployed"
LOCK="${HERE}/.deployed.lock"
ANCHOR="${HERE}/release-key-fingerprint.txt"
READY_SECONDS="${OYL_DEPLOY_READY_SECONDS:-120}"
IMAGE_REPOSITORY='onyourleft-instance'
started_at="$(date +%s)"
ROOT=''
WORK=''
VERIFIED_COMMIT=''
# The compose file of the commit that is running, saved before any checkout.
RUNNING_DIR=''
RUNNING_COMPOSE=''
# The commit a FAIL checks out again, and how the PASS line names it: set at
# step 3, cleared once the new image is up.
RESTORE=''
RESTORE_SAYS=''

pass() { printf 'PASS %s\n' "$1"; }
stop() {
  printf 'FAIL %s\n' "$1"
  restore_checkout
  exit 1
}

# restore_checkout: after a FAIL between step 3 and the new image being up,
# the clone back on the commit it is to be on. Never calls stop.
restore_checkout() {
  local commit="${RESTORE}"
  [ -n "${commit}" ] || return 0
  RESTORE=''
  if object_id "${commit}" &&
    git -C "${ROOT}" checkout --quiet --detach "${commit}^{commit}" > /dev/null 2>&1 &&
    [ "$(git -C "${ROOT}" rev-parse HEAD 2> /dev/null)" = "${commit}" ]; then
    printf 'PASS checkout -- %s\n' "${RESTORE_SAYS}"
  else
    printf 'FAIL checkout -- the clone could not be put back on the commit it was on: check it out by hand (.deployed names it) before the next deploy\n'
  fi
}
say() { printf 'deploy: %s\n' "$1" >&2; }

# object_id <value>: true when the value is a full object id, 40 or 64 lower
# case hex digits, and so can never be read by git as an option. Every commit
# handed to git is one: .deployed's are checked by state_ids before git is
# called, and the others come from rev-parse. Not `--end-of-options` on
# `checkout`: git 2.43, Ubuntu 24.04's, reads it there as a path (#3871).
object_id() { [[ "$1" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]]; }

# unsafe_clone_config: true when the clone's own config (.git/config and, with
# extensions.worktreeConfig, .git/config.worktree: system and global are off)
# defines a filter
# (whose smudge or clean program git runs at checkout for a path an attribute
# names, from .git/info/attributes as well as the tree), includes another
# file, or names a remote's upload-pack or receive-pack program (which runs
# on this machine for a remote that is a local path), core.alternateRefsCommand
# (which runs at a fetch where objects/info/alternates exists) or
# gc.recentObjectsHook (which runs at a gc, and a fetch may start one), or
# sets any protocol.* key (GIT_ALLOW_PROTOCOL overrides them all; refused as
# well, so a clone that relies on one is found), or defines any alias (an
# alias.remote-file or alias.remote-ssh is what git runs for a file:: or
# ssh:: remote, or a remote's vcs=file or vcs=ssh, as no helper by that name
# ships, and both schemes are allowed; no deploy needs an alias):
# pin_git_config can override none of them (#3898).
unsafe_clone_config() {
  [ -n "$(git -C "${ROOT}" config --no-includes --name-only \
    --get-regexp '^(filter|include|includeif)[.]|^remote[.].*[.](uploadpack|receivepack)$|^core[.]alternaterefscommand$|^gc[.]recentobjectshook$|^protocol[.]|^alias[.]' 2> /dev/null)" ]
}

# unsafe_clone_attributes <commit>: true when the clone has git attributes
# from anywhere but the tree checked out (#3961): a .git/info/attributes that
# is not empty, a core.attributesFile or attr.tree setting in its config (not
# pin_git_config's own, which is the command line's scope), or a
# .gitattributes git does not track, ignored or not, in a directory <commit>'s
# tree has (#3963): the only places git applies one to a file the checkout
# writes or the tree proof hashes. One in a directory the tree does not have
# (node_modules/, say) applies to no tracked file, and is not walked. The
# user-level and system files and GIT_ATTR_SOURCE are off (pin_git_config). An attribute can
# tell git to convert a file between the disk and the index
# (working-tree-encoding, text, eol, ident), and git then reads a file whose
# bytes nobody signed as the signed one: the status check and the tree proof
# both hash through the conversion. A working-tree-encoding of UTF-7 let an
# edited script, with its `set -euo pipefail` line swallowed into the comment
# above it, pass both. prove_tree's second pass refuses a converted file
# whatever the source; this finds the known ones first, in check_out before
# the checkout, once the status check has read the index. Also true when it
# cannot tell.
unsafe_clone_attributes() {
  local commit="$1" info list dir path found=''
  info="$(git -C "${ROOT}" rev-parse --git-path info/attributes 2> /dev/null)" || return 0
  case "${info}" in /*) ;; *) info="${ROOT}/${info}" ;; esac
  [ ! -s "${info}" ] || return 0
  info="$(git -C "${ROOT}" config --no-includes --show-scope --name-only \
    --get-regexp '^core[.]attributesfile$|^attr[.]tree$' 2> /dev/null | grep -v '^command[[:space:]]')"
  [ -z "${info}" ] || return 0
  # The tree's directories, NUL-separated, the root first (an empty name).
  list="$(mktemp)" || return 0
  if ! { printf '\0' && git -C "${ROOT}" ls-tree -r -d -z --name-only "${commit}"; } > "${list}" 2> /dev/null; then
    rm -f "${list}"
    return 0
  fi
  while IFS= read -r -d '' dir; do
    path="${dir:+${dir}/}.gitattributes"
    [ -e "${ROOT}/${path}" ] || [ -L "${ROOT}/${path}" ] || continue
    [ -n "$(git -C "${ROOT}" ls-files -- ":(literal)${path}" 2> /dev/null)" ] || {
      found=1
      break
    }
  done < "${list}"
  rm -f "${list}"
  [ -n "${found}" ]
}

# snapshot_name <value>: true when the value is a snapshot's name as the
# backup command makes one (snapshot-<time>): letters, digits and hyphens, so
# never a path out of the pre-deploy folder it is joined to (#3869).
snapshot_name() { [[ "$1" =~ ^snapshot-[0-9A-Za-z-]+$ ]]; }
elapsed() { printf '%s' "$(($(date +%s) - started_at))"; }

# The lock's fd 9 closed for every git and docker call: a process they leave
# behind would otherwise hold the lock after this run ends.
# shellcheck disable=SC2032 # unconverted runs the binary through xargs, on purpose
git() { command git "$@" 9>&-; }
docker() { command docker "$@" 9>&-; }

# The build's work directory, made in step 4, and the running compose file's.
trap 'rm -rf ${WORK:+"${WORK}"} ${RUNNING_DIR:+"${RUNNING_DIR}"}' EXIT

# compose <image> <args...>: every compose call goes through here. compose.yaml
# has `image: ${OYL_INSTANCE_IMAGE:?...}`, and Compose reads the whole file for
# every command, `ps` and `exec` too, so a call without it fails before it does
# anything. An empty <image> is refused here for the same reason.
compose() { compose_with "${HERE}/compose.yaml" "$@"; }

# running_compose <image> <args...>: the same, with the compose file of the
# commit that is running (save_running_compose), for the reads and the
# snapshot before anything changes. --project-directory stays this directory,
# so .env and the relative paths in the file are the same ones.
running_compose() { compose_with "${RUNNING_COMPOSE}" "$@"; }

compose_with() {
  local file="$1" image="$2"
  shift 2
  [ -n "${image}" ] && [ -n "${file}" ] || return 1
  OYL_INSTANCE_IMAGE="${image}" docker compose --project-directory "${HERE}" -f "${file}" "$@"
}

# save_running_compose: the compose file of the commit .deployed records, or,
# with none recorded, the one checked out now, copied aside before step 3
# rewrites it.
save_running_compose() {
  local commit prefix
  RUNNING_DIR="$(mktemp -d)" || stop 'compose -- could not make a work directory'
  RUNNING_COMPOSE="${RUNNING_DIR}/compose.yaml"
  commit="$(state commit)"
  if [ -n "${commit}" ]; then
    if ! prefix="$(git -C "${HERE}" rev-parse --show-prefix 2> /dev/null)" ||
      ! git -C "${ROOT}" show --end-of-options "${commit}:${prefix}compose.yaml" > "${RUNNING_COMPOSE}" 2> /dev/null; then
      stop "compose -- the running commit's compose file could not be read from the clone"
    fi
  else
    cp "${HERE}/compose.yaml" "${RUNNING_COMPOSE}" ||
      stop 'compose -- the compose file could not be copied aside'
  fi
}

# running_image: the image for the reads before anything changes, `ps` and the
# counts: the one .deployed says is running. On a box with no .deployed yet, a
# name that is never started: `ps` and `exec` need the file to parse, and do
# not use the image.
running_image() {
  local image
  image="$(state image)"
  printf '%s' "${image:-${IMAGE_REPOSITORY}:not-recorded}"
}

state() { [ -f "${STATE}" ] && sed -n "s/^$1=//p" "${STATE}" | head -n 1; }

# state_ids: every commit .deployed records is empty or a full object id
# (object_id), checked before any git call takes one.
state_ids() {
  local key value
  for key in commit previous_commit; do
    value="$(state "${key}")"
    [ -z "${value}" ] || object_id "${value}" ||
      stop "state -- .deployed records a ${key} that is not a full object id; nothing was changed: check .deployed by hand"
  done
}

# write_state <key=value>...: the whole file, owner-only.
write_state() {
  (
    umask 077
    printf '%s\n' "$@" > "${STATE}"
  ) || stop 'state -- could not write .deployed beside deploy.sh'
}

# required_names <compose file>: the variables the file requires
# (`${NAME:?...}`), one per line, but OYL_INSTANCE_IMAGE, which this script
# sets.
required_names() {
  grep -oE '[$][{][A-Z0-9_]+:[?]' "$1" | sed -E 's/^[$][{]([A-Z0-9_]+):[?]$/\1/' | sort -u |
    grep -vx OYL_INSTANCE_IMAGE
}

# env_value <name>: the value Compose interpolates for <name>: the
# environment's, else the last line of .env that sets it (`NAME=` or
# `NAME:`), read as Compose reads a dotenv value: inside its quotes, or up to
# a `#` after a space. A value that starts with `#` is a value to Compose, not
# a comment. Never printed by any caller.
env_value() {
  local name="$1" value
  if [ -n "${!name:-}" ]; then
    printf '%s' "${!name}"
    return
  fi
  value="$(sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?${name}[[:space:]]*[=:][[:space:]]*//p" "${HERE}/.env" |
    tail -n 1)"
  case "${value}" in
    \"*) value="${value#\"}" value="${value%%\"*}" ;;
    \'*) value="${value#\'}" value="${value%%\'*}" ;;
    *) value="$(sed -E -e 's/[[:space:]]+#.*$//' -e 's/[[:space:]]+$//' <<< "${value}")" ;;
  esac
  printf '%s' "${value}"
}

# required_unset <compose file>: the variables the file requires that neither
# .env nor the environment gives a value: comma-separated names, never a
# value. Compose reads the whole file for every command, so one of these
# missing fails each of them, `ps` included. The early check, before Docker is
# asked; compose_reads_env is Compose's own answer, once Docker is reachable.
required_unset() {
  local name missing=''
  while IFS= read -r name; do
    [ -n "$(env_value "${name}")" ] || missing="${missing:+${missing}, }${name}"
  done < <(required_names "$1")
  printf '%s' "${missing}"
}

# env_from <name>: where env_value found <name>'s value, for a FAIL line to
# name (#3899): "the environment" or ".env". Never the value.
env_from() {
  if [ -n "${!1:-}" ]; then printf 'the environment'; else printf '.env'; fi
}

# security_txt_preflight: the deploy's refusal of the security.txt settings
# the instance would refuse at start (#3899; lib.sh,
# vps_security_txt_refusal), each of which would otherwise pass this
# preflight, fail /ready, and set off the rollback, the snapshot restore and
# the key rotation: one set without the other, a Contact that is not an https:
# URL or a mailto: address, an Expires that is not an RFC 3339 time or is more
# than a year ahead. And one it would serve, but should not deploy with
# (#3882; the header says why): an Expires that has passed or is
# VPS_SECURITY_TXT_MIN_DAYS days away or less. Neither set is no file, and
# nothing to check. Each FAIL names the setting and where its value came
# from, never the value.
security_txt_preflight() {
  local contact expires refusal c e alone='the instance refuses to start with one alone; set both'
  contact="$(vps_trim "$(env_value OYL_INSTANCE_SECURITY_CONTACT)")"
  expires="$(vps_trim "$(env_value OYL_INSTANCE_SECURITY_EXPIRES)")"
  c="OYL_INSTANCE_SECURITY_CONTACT (from $(env_from OYL_INSTANCE_SECURITY_CONTACT))"
  e="OYL_INSTANCE_SECURITY_EXPIRES (from $(env_from OYL_INSTANCE_SECURITY_EXPIRES))"
  refusal="$(vps_security_txt_refusal "${contact}" "${expires}")" || case "${refusal}" in
    expires-alone) stop "preflight -- ${e} is set and OYL_INSTANCE_SECURITY_CONTACT is not: ${alone}; nothing was changed" ;;
    contact-alone) stop "preflight -- ${c} is set and OYL_INSTANCE_SECURITY_EXPIRES is not: ${alone}; nothing was changed" ;;
    contact) stop "preflight -- ${c} is not an https: URL or a mailto: address the instance takes; nothing was changed" ;;
    form) stop "preflight -- ${e} is not an RFC 3339 time, such as 2027-06-01T00:00:00Z; nothing was changed" ;;
    far) stop "preflight -- ${e} is more than a year ahead, which the instance refuses at start (RFC 9116 section 2.5.5): set a time within the next year; nothing was changed" ;;
    *) stop 'preflight -- the security.txt settings are refused; nothing was changed' ;;
  esac
  [ -n "${expires}" ] || return 0
  [ $(($(vps_iso_epoch "${expires}") - $(date +%s))) -gt $((VPS_SECURITY_TXT_MIN_DAYS * 86400)) ] ||
    stop "preflight -- ${e} has passed or is ${VPS_SECURITY_TXT_MIN_DAYS} days away or less: set a later time, within the next year, and deploy again; nothing was changed"
}

# compose_reads_env <image> <what>: Compose's own reading of .env against the
# compose file checked out (`config -q`), the check that decides: a dotenv
# form required_unset reads differently (an unclosed quote, a value that is
# another, empty variable) is refused here. Compose's message is never
# printed, since it may quote a line of .env: only a name it says is missing,
# and only when it is one the compose file requires.
compose_reads_env() {
  local said name
  said="$(compose "$1" config -q 2>&1 > /dev/null)" && return 0
  name="$(sed -n -E 's/.*required variable ([A-Z0-9_]+) is missing a value.*/\1/p' <<< "${said}" | head -n 1)"
  if [ -n "${name}" ] && required_names "${HERE}/compose.yaml" | grep -xF -- "${name}" > /dev/null; then
    stop "preflight -- Docker Compose reads no value for ${name} from .env beside $2: instance.env.example says what it is"
  fi
  stop "preflight -- Docker Compose cannot read $2 with the .env beside it (a line it does not parse, or a value it refuses); its message is not printed, as it may quote .env: check .env against instance.env.example"
}

usage() {
  printf 'usage: deploy.sh hosted-v<major>.<minor>.<patch> [--interrupt-rides]\n       deploy.sh --rollback [--interrupt-rides]\n' >&2
  exit 2
}

# --- 1. the trust anchor ------------------------------------------------------

# pinned_fingerprint: the one fingerprint in the anchor file, upper case with
# no spaces, or nothing when the file has none or more than one.
pinned_fingerprint() {
  local lines
  [ -f "${ANCHOR}" ] || return 1
  lines="$(sed -e 's/#.*//' -e 's/[[:space:]]//g' "${ANCHOR}" | grep -v '^$' | tr 'a-f' 'A-F')"
  [ "$(grep -c . <<< "${lines}")" -eq 1 ] || return 1
  [[ "${lines}" =~ ^([0-9A-F]{40}|[0-9A-F]{64})$ ]] || return 1
  printf '%s' "${lines}"
}

# --- 2. the tag ---------------------------------------------------------------

# hosted_tag <name>: true when the name is a hosted deploy's tag,
# hosted-v<major>.<minor>.<patch> with an optional -suffix: no leading zeros,
# at most 128 characters, and a name git takes. v* is the product releases'
# series (the app and the self-hosters' image), never a hosted deploy's.
hosted_tag() {
  local re='^hosted-v(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)(-[0-9A-Za-z]+([.][0-9A-Za-z]+)*)?$'
  [ "${#1}" -le 128 ] && [[ "$1" =~ ${re} ]] && git check-ref-format "refs/tags/$1"
}

# signed_by_pinned <status>: true when gpg's status lines say the signature is
# good and every key that made it is the pinned one. VALIDSIG's last field is
# the PRIMARY key's fingerprint (a subkey may sign); without it, the signing
# key's own.
signed_by_pinned() {
  local status="$1" pinned="$2" line fields primary seen=''
  grep -q '^\[GNUPG:\] GOODSIG ' <<< "${status}" || return 1
  if grep -qE '^\[GNUPG:\] (BADSIG|ERRSIG|EXPSIG|EXPKEYSIG|REVKEYSIG) ' <<< "${status}"; then
    return 1
  fi
  while IFS= read -r line; do
    case "${line}" in '[GNUPG:] VALIDSIG '*) ;; *) continue ;; esac
    read -r -a fields <<< "${line}"
    primary="${fields[11]:-${fields[2]:-}}"
    [ "$(printf '%s' "${primary}" | tr 'a-f' 'A-F')" = "${pinned}" ] || return 1
    seen=1
  done <<< "${status}"
  [ -n "${seen}" ]
}

# verify_tag <tag> <pinned>: every refusal in step 2. Sets VERIFIED_COMMIT.
verify_tag() {
  local tag="$1" pinned="$2"
  VERIFIED_COMMIT=''
  case "${tag}" in
    v*) stop "tag -- a v* tag is a product release (the app and the self-hosters' image), never a hosted deploy: deploy a hosted-v<major>.<minor>.<patch> tag (oyl-release makes them)" ;;
  esac
  hosted_tag "${tag}" ||
    stop 'tag -- not a hosted deploy tag: hosted-v<major>.<minor>.<patch>, an optional -suffix, no leading zeros, at most 128 characters'
  git -C "${ROOT}" fetch --quiet --no-tags origin \
    '+refs/heads/main:refs/remotes/origin/main' "refs/tags/${tag}:refs/tags/${tag}" > /dev/null 2>&1 ||
    stop 'fetch -- the tag or main could not be fetched from origin, or the tag here differs from origin'
  pass 'fetch -- the tag and main fetched from origin'
  verify_local "${tag}" "${pinned}"
}

# verify_local <tag> <pinned>: step 2's checks of a tag in the clone, with no
# fetch: the object, its signature, its name and its commit on origin's main
# as last fetched. Sets VERIFIED_COMMIT.
verify_local() {
  local tag="$1" pinned="$2" object status commit
  VERIFIED_COMMIT=''
  object="$(git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}")" ||
    stop 'tag -- not found in the clone'
  [ "$(git -C "${ROOT}" cat-file -t "${object}")" = tag ] ||
    stop 'tag -- a lightweight tag: only a signed annotated tag is deployed'
  [ "$(git -C "${ROOT}" cat-file -p "${object}" | sed -n 's/^type //p' | head -n 1)" = commit ] ||
    stop 'tag -- it does not point at a commit'
  # gpg's status lines are on stderr with --raw; stdout is thrown away.
  if ! status="$(git -C "${ROOT}" verify-tag --raw "${object}" 2>&1 > /dev/null)"; then
    stop 'signature -- the tag has no good signature'
  fi
  signed_by_pinned "${status}" "${pinned}" ||
    stop 'signature -- the tag is not signed by the pinned release key'
  pass 'signature -- a good signature by the pinned release key'
  # verify-tag checks the signature over the object, not the name asked for:
  # a ref renamed onto an older signed tag object would pass it. The object's
  # own name must be the one requested.
  [ "$(git -C "${ROOT}" cat-file -p "${object}" | sed -n 's/^tag //p' | head -n 1)" = "${tag}" ] ||
    stop 'tag -- the signed tag object is named for a different tag than the one requested'
  pass 'tag -- the signed object carries the requested name'
  commit="$(git -C "${ROOT}" rev-parse --verify --quiet "${object}^{commit}")" ||
    stop 'tag -- its commit could not be read'
  git -C "${ROOT}" merge-base --is-ancestor "${commit}" refs/remotes/origin/main ||
    stop 'tag -- its commit is not reachable from main'
  pass 'tag -- its commit is reachable from main'
  VERIFIED_COMMIT="${commit}"
}

# not_backwards <commit> <running>: a deploy only goes forward (#3867).
# The verified commit must be a descendant of the one running. An ancestor of
# it (an older commit), a commit on a side branch that is neither behind nor
# ahead, and a merge-base that cannot answer are all refused: the question is
# asked so that every answer but "ahead" stops. Nothing is running from a tag
# (no <running>): nothing to compare. A --rollback never comes here. This
# does not tell a superseded tag object put back under its old name from the
# one that replaced it when both are ahead of the running commit
# (docs/self-hosting/vps.md, section 6.2, step 1).
not_backwards() {
  local commit="$1" running="$2"
  [ -n "${running}" ] || return 0
  git -C "${ROOT}" merge-base --is-ancestor "${running}" "${commit}" 2> /dev/null ||
    stop 'tag -- its commit is not ahead of the one running (it is older, on another branch, or could not be compared): a deploy only goes forward. deploy.sh --rollback goes back to the version before; to run older code, revert it on main and sign a new tag'
  pass 'tag -- its commit is ahead of the one running'
}

# --- 3. the checkout ----------------------------------------------------------

check_out() {
  local commit="$1" changes flags
  # A status that fails is not a clean clone (#3898).
  # --ignore-submodules=all: a nested repository's status would read its own
  # config, filters included, which the preflight never saw.
  changes="$(git -C "${ROOT}" status --porcelain --untracked-files=no --ignore-submodules=all)" ||
    stop 'checkout -- git status failed, so whether the clone has changes to tracked files is not known'
  [ -z "${changes}" ] ||
    stop 'checkout -- the clone has changes to tracked files; deploy.sh deploys a tag exactly'
  # The status cannot see a file the index marks skip-worktree (`S`) or
  # assume-unchanged (a lower-case tag): an edited Dockerfile with either
  # bit was built. So neither bit may be set anywhere.
  flags="$(git -C "${ROOT}" ls-files -v)" ||
    stop 'checkout -- git ls-files failed, so whether the index hides a change is not known'
  ! grep -q '^[Sa-z] ' <<< "${flags}" ||
    stop 'checkout -- the index marks a tracked file skip-worktree or assume-unchanged, which hides a change from the status check: clear the bit (git ls-files -v names the file); nothing was changed'
  object_id "${commit}" || stop 'checkout -- the commit to check out is not a full object id'
  # The root tree, hash-checked as git peels to it (prove_tree), before
  # unsafe_clone_attributes lists its directories: a swapped one is refused
  # as what it is, not as attributes it could not read (#3963).
  object_id "$(git -C "${ROOT}" rev-parse --verify --quiet "${commit}^{tree}" 2> /dev/null)" ||
    stop "checkout -- the signed commit's tree cannot be read: an object in the clone is not what its id says (git fsck names it); nothing was changed"
  ! unsafe_clone_attributes "${commit}" ||
    stop "checkout -- the clone has git attributes from outside the tree (a .git/info/attributes, a core.attributesFile or attr.tree setting, or a .gitattributes git does not track), which can make git read a changed file as the signed one: remove them (git ls-files -o names an untracked one); nothing was changed"
  # `^{commit}`: a local branch named for the id would win over the bare id.
  git -C "${ROOT}" checkout --quiet --detach "${commit}^{commit}" ||
    stop 'checkout -- the verified commit could not be checked out'
  [ "$(git -C "${ROOT}" rev-parse HEAD 2> /dev/null)" = "${commit}" ] ||
    stop 'checkout -- what is checked out is not the verified commit'
  # Here and not only in after_release, so a run a FAIL ends before that one
  # leaves it so too.
  vps_settle_guarded "${ROOT}" "${HERE}" > /dev/null
  pass 'checkout -- the verified commit is checked out'
  prove_tree "${commit}"
}

# prove_tree <commit>: the files checked out are the commit's tree, byte for
# byte (#3921, #3961). git does not hash-check a tree or a blob it reads, at
# checkout or anywhere: whoever can write to .git/objects can put another
# tree's bytes under the commit's tree id, and the checkout, the HEAD check and
# the build all take them. The commit itself is hash-checked: git parses a
# commit through parse_object, which does, so its tree line is the signed one
# (the suite's swapped-commit case holds that, under the box's git too).
#
# So the tree's id is computed again from what is on disk (tree_proof): every
# file the index names (every path the checkout wrote, and no untracked one:
# .env and secrets/ are not in it). About a second for this repository's
# files on a laptop, which the box spends once a deploy; `git fsck --strict`
# would read every object in the clone, the history included. The build does
# not read this checkout: it reads a `git archive` of the commit, proved the
# same way (build_context, #3963).
#
# That hashing converts as `git add` does (#3961): an attribute or setting
# that converts a file (working-tree-encoding, text, eol, ident,
# core.autocrlf) makes bytes nobody signed hash to the signed blob. So a
# second pass, `unconverted`, hashes every regular file again with no
# conversion and compares each with the blob the fresh index holds for it. A
# symbolic link needs no second pass: git hashes a link's target as it is,
# with no conversion, so the first pass compared it already (a second would
# hash the file it points at). check_out refuses the attributes it knows of
# (unsafe_clone_attributes) and pin_git_config pins core.autocrlf; this
# pass is what holds whatever the source, a converting .gitattributes in the
# signed tree included: such a file refuses every deploy of that tag, by
# design.
prove_tree() {
  local commit="$1" tree dir proved=1
  # git hash-checks the root tree as it peels to it here, and stops on one
  # whose bytes are not its id's (check_out has peeled it once already, before
  # the checkout: the suite's swapped-root case); the comparison below finds a
  # subtree or a blob, which nothing else reads whole.
  tree="$(git -C "${ROOT}" rev-parse --verify --quiet "${commit}^{tree}" 2> /dev/null)"
  object_id "${tree}" ||
    stop "checkout -- the files checked out are not the signed commit's tree: an object in the clone is not what its id says (git fsck names it); nothing was built"
  dir="$(mktemp -d)" || stop 'checkout -- could not make a directory for the tree proof'
  if git -C "${ROOT}" ls-files -z > "${dir}/list" 2> /dev/null; then
    tree_proof "${ROOT}" "${tree}" "${dir}"
    proved=$?
  fi
  rm -rf "${dir}"
  case "${proved}" in
    0) pass "checkout -- the files checked out are the signed commit's tree" ;;
    2) stop "checkout -- a file checked out is not the signed commit's bytes, though git converts it to them (an attribute such as working-tree-encoding, text, eol or ident, or core.autocrlf), so the build would read bytes nobody signed; nothing was built" ;;
    *) stop "checkout -- the files checked out are not the signed commit's tree: an object in the clone is not what its id says (git fsck names it); nothing was built" ;;
  esac
}

# proof_git <git dir> <work> <index> <git args...>: git on the files in
# <work>, the clone's working tree or the build context, with the clone's
# objects and the fresh index <index>.
proof_git() {
  local gitdir="$1" work="$2" index="$3"
  shift 3
  GIT_DIR="${gitdir}" GIT_WORK_TREE="${work}" GIT_INDEX_FILE="${index}" git -C "${work}" "$@"
}

# tree_proof <work> <tree> <dir>: whether the files in <work> that <dir>/list
# names (NUL-separated, relative to <work>) are the tree <tree>, every path,
# mode and blob (#3921, #3961, #3963). Each is hashed into a fresh index,
# <dir>/index, with --info-only so no object is written, and that index's tree
# written: its id is <tree> only if every path, mode and blob is the signed
# one, and a path left out or added changes it too. Then the index must hold
# as many entries as the list named, because update-index skips a path with a
# .git in it and says nothing (#3963). Returns 0 when they are the tree; 2
# when they are only through a conversion git makes on the way in
# (unconverted); 1 when they are not, or anything fails.
tree_proof() {
  local work="$1" tree="$2" dir="$3" gitdir got listed indexed
  gitdir="$(git -C "${ROOT}" rev-parse --absolute-git-dir 2> /dev/null)" || return 1
  proof_git "${gitdir}" "${work}" "${dir}/index" update-index --add --info-only -z --stdin \
    < "${dir}/list" > /dev/null 2>&1 || return 1
  got="$(proof_git "${gitdir}" "${work}" "${dir}/index" write-tree 2> /dev/null)" || return 1
  [ "${got}" = "${tree}" ] || return 1
  proof_git "${gitdir}" "${work}" "${dir}/index" ls-files -s -z > "${dir}/entries" 2> /dev/null || return 1
  listed="$(tr -cd '\000' < "${dir}/list" | wc -c | tr -d '[:space:]')"
  indexed="$(tr -cd '\000' < "${dir}/entries" | wc -c | tr -d '[:space:]')"
  [ -n "${listed}" ] && [ "${listed}" = "${indexed}" ] || return 1
  unconverted "${gitdir}" "${work}" "${dir}" || return 2
}

# unconverted <git dir> <work> <dir>: true when every regular file
# <dir>/entries (the fresh index's `ls-files -s -z`) names hashes, as it is
# on disk in <work> and with no conversion, to the blob that index holds for
# it (#3961). Paths go NUL-separated to `xargs -0`: hash-object's
# --stdin-paths reads one per line, and a path may hold a newline. False when
# anything fails, a write of either list included (#3963), so a pass that
# read nothing, or left a file out, never passes.
unconverted() {
  local gitdir="$1" work="$2" dir="$3" record meta mode id
  # Each entry is `<mode> <id> <stage>`, a tab, the path, and a NUL.
  while IFS= read -r -d '' record; do
    meta="${record%%$'\t'*}"
    mode="${meta%% *}"
    id="${meta#* }"
    id="${id%% *}"
    case "${mode}" in
      100644 | 100755)
        printf '%s\n' "${id}" >&3 || return 1
        printf '%s\0' "${record#*$'\t'}" || return 1
        ;;
    esac
  done < "${dir}/entries" > "${dir}/paths" 3> "${dir}/want" || return 1
  [ -s "${dir}/want" ] || return 1
  # The git binary, not the function: xargs is given no fd 9 to pass on.
  # shellcheck disable=SC2033
  (cd "${work}" && GIT_DIR="${gitdir}" GIT_WORK_TREE="${work}" xargs -0 git hash-object --no-filters -- \
    < "${dir}/paths" > "${dir}/got" 2> /dev/null 9>&-) || return 1
  cmp -s "${dir}/want" "${dir}/got"
}

# --- 4. build and scan --------------------------------------------------------

# build_context <commit>: step 4's first step (#3963): the build context, a
# fresh directory in WORK holding the commit's tree as `git archive` writes
# it, and nothing else, proved to be that tree as the checkout is
# (tree_proof: every file in it, found with `find`, not git, so nothing git
# would leave out of a listing is missed). The clone is never the context, so
# a file git does not track there, ignored or not, named .git or a FIFO, is
# not in it, whichever builder reads it and however a .dockerignore is read.
# git does not hash-check what it archives any more than what it checks out,
# hence the proof; it also refuses an archive that an export-ignore or
# export-subst attribute in the signed tree changed. Sets CONTEXT.
CONTEXT=''
build_context() {
  local commit="$1" tree dir proved=1
  tree="$(git -C "${ROOT}" rev-parse --verify --quiet "${commit}^{tree}" 2> /dev/null)"
  object_id "${tree}" || stop "build context -- the signed commit's tree could not be read; nothing was built"
  CONTEXT="${WORK}/context"
  dir="${WORK}/context-proof"
  mkdir "${CONTEXT}" "${dir}" || stop 'build context -- could not make a directory for it; nothing was built'
  git -C "${ROOT}" archive --format=tar "${commit}" 2> /dev/null | tar -xf - -C "${CONTEXT}" > /dev/null 2>&1 ||
    stop 'build context -- git archive of the signed commit could not be written to a directory; nothing was built'
  if (cd "${CONTEXT}" && find . -mindepth 1 ! -type d -print0) > "${dir}/list" 2> /dev/null; then
    tree_proof "${CONTEXT}" "${tree}" "${dir}"
    proved=$?
  fi
  rm -rf "${dir}"
  [ "${proved}" -eq 0 ] ||
    stop "build context -- the files git archive wrote are not the signed commit's tree (an object in the clone is not what its id says, or an export-ignore or export-subst attribute changed the archive); nothing was built"
  pass "build context -- the signed commit's tree, written by git archive, and nothing else"
}

build_and_scan() {
  local commit="$1" image="$2" base document layers scan vex=()
  WORK="$(mktemp -d)" || stop 'build -- could not make a work directory'
  build_context "${commit}"
  # The final stage's base, as scan-instance-image.yml reads it.
  base="$(awk 'tolower($1) == "from" { for (i = 2; i <= NF; i++) if ($i !~ /^--/) { image = $i; break } } END { print image }' \
    "${ROOT}/apps/instance/Dockerfile")"
  [ -n "${base}" ] || stop 'base image -- apps/instance/Dockerfile names none'
  bash "${ROOT}/scripts/verify-dhi-image.sh" --vex-dir "${WORK}/vex" "${base}" > /dev/null 2>&1 9>&- ||
    stop 'base image -- the Docker Hardened Image did not verify'
  pass 'base image -- verified, and its VEX document kept'
  say 'building the image'
  # BuildKit, whatever the caller's DOCKER_BUILDKIT says (#3963): the legacy
  # builder does not read Dockerfile.dockerignore, so its image would hold
  # every signed file of the folders the Dockerfile copies, tests and
  # fixtures too, and not be the one CI builds and scans.
  DOCKER_BUILDKIT=1 docker build --quiet --build-arg "OYL_INSTANCE_COMMIT=${commit}" \
    -f "${CONTEXT}/apps/instance/Dockerfile" -t "${image}" "${CONTEXT}" > /dev/null 2>&1 ||
    stop 'build -- the image did not build'
  pass 'build -- the image is built from the tagged commit'
  # #4159: the project VEX statement for CVE-2026-136270 rests on the image
  # holding no setuid, setgid or capability file (LAYER004), and CI checks that
  # only of the image it builds: this is the one the box built. Its output is
  # kept only to tell a check that could not read the image (LAYER003) from
  # an image that fails it; none of it is printed, as it names paths from the
  # image. The check runs from a directory the deploy made (WORK), so nothing
  # in the clone's working directory can affect it; ROOT is git's absolute
  # top level, so the script's path does not depend on that directory.
  if ! layers="$(cd "${WORK}" && bash "${ROOT}/scripts/check-image-layers.sh" "${image}" 2>&1 9>&-)"; then
    if grep -q '^check-image-layers: LAYER003 ' <<< "${layers}"; then
      stop 'image layers -- the check could not read the image or could not run (LAYER003; it needs docker, python3, and zstd for a zstd layer): not started'
    fi
    stop 'image layers -- the image carries an env file, a secret, or a setuid, setgid or capability file, or the check did not finish: not started'
  fi
  pass 'image layers -- no env file, secret, setuid, setgid or capability file in any layer'
  for document in "${WORK}"/vex/*.vex.json; do
    [ -f "${document}" ] && vex+=(--vex "${document}")
  done
  [ "${#vex[@]}" -gt 0 ] || stop 'CVE scan -- no VEX document was kept for the base image'
  # #3934: and the project's own VEX document, as scan-instance-image.yml passes it.
  # Its output is kept only to tell a refused VEX document from a CVE; none of
  # it is printed.
  if ! scan="$(bash "${ROOT}/scripts/scan-image-cves.sh" "${vex[@]}" \
    --project-vex "${ROOT}/apps/instance/deploy/instance.vex.json" "${image}" 2>&1 9>&-)"; then
    # A line that STARTS with the code (#4112): a CVE line's fields come from
    # the image, and may hold the same words anywhere else in it.
    if grep -q '^scan-image-cves: CVE003 ' <<< "${scan}"; then
      stop 'CVE scan -- the project VEX document was refused (CVE003): not started'
    fi
    stop 'CVE scan -- the image holds a critical or high CVE with a fix, or the scan did not run: not started'
  fi
  pass 'CVE scan -- no critical or high CVE with a fix'
}

# --- 5. rides -----------------------------------------------------------------

# Inside the instance's container (its image has no shell, so node): the
# metrics token from the secrets folder, never printed, and two counts out.
# shellcheck disable=SC2016 # JavaScript, not shell
RIDES_JS='
const token = require("node:fs").readFileSync(process.env.OYL_INSTANCE_SECRETS_DIR + "/metrics-token", "utf8").trim();
fetch("http://127.0.0.1:8787/metrics", { headers: { authorization: `Bearer ${token}` } }).then(async (r) => {
  if (!r.ok) process.exit(1);
  const body = await r.text();
  const count = (name) => {
    const m = body.match(new RegExp(`^${name} (\\d+)$`, "m"));
    if (m === null) process.exit(1);
    return m[1];
  };
  process.stdout.write(`${count("oyl_instance_rooms_running")} ${count("oyl_instance_riders_seated")}`);
}, () => process.exit(1));
'

# rides_check <interrupt>: before anything stops the running instance. Sets
# RUNNING to the instance's container, and PS_FAILED when `compose ps` could
# not say: that is treated as rides on the box, as unreadable counts are.
RUNNING=''
PS_FAILED=''
rides_check() {
  local interrupt="$1" counts rooms riders
  RUNNING=''
  PS_FAILED=''
  if ! RUNNING="$(running_compose "$(running_image)" ps -q instance 2> /dev/null)"; then
    RUNNING=''
    PS_FAILED=1
    [ -n "${interrupt}" ] && {
      pass 'rides -- docker compose could not say what is running; going on because of --interrupt-rides'
      return 0
    }
    stop 'rides -- docker compose could not say what is running; treated as rides on it (--interrupt-rides goes on regardless)'
  fi
  if [ -z "${RUNNING}" ]; then
    pass 'rides -- no instance is running, so no ride is interrupted'
    return 0
  fi
  if ! counts="$(running_compose "$(running_image)" exec -T instance node -e "${RIDES_JS}" 2> /dev/null)" ||
    ! [[ "${counts}" =~ ^([0-9]+)\ ([0-9]+)$ ]]; then
    [ -n "${interrupt}" ] && {
      pass 'rides -- the counts could not be read; going on because of --interrupt-rides'
      return 0
    }
    stop 'rides -- the running instance did not give its room counts; treated as rides on it (--interrupt-rides goes on regardless)'
  fi
  rooms="${BASH_REMATCH[1]}"
  riders="${BASH_REMATCH[2]}"
  if [ "${rooms}" -gt 0 ]; then
    [ -n "${interrupt}" ] && {
      pass "rides -- interrupting ${rooms} room(s) running and ${riders} rider(s) seated (--interrupt-rides)"
      return 0
    }
    stop "rides -- ${rooms} room(s) running and ${riders} rider(s) seated: a race does not resume after a restart. Deploy when the rooms list is empty, or pass --interrupt-rides for a fix that cannot wait"
  fi
  pass 'rides -- no room is running'
}

# --- 7. the stack -------------------------------------------------------------

# ready <image>
ready() {
  compose "$1" exec -T instance node -e \
    "fetch('http://127.0.0.1:8787/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
    > /dev/null 2>&1
}

# wait_ready <image>
wait_ready() {
  local waited=0
  while [ "${waited}" -lt "${READY_SECONDS}" ]; do
    ready "$1" && return 0
    sleep 2
    waited=$((waited + 2))
  done
  return 1
}

# start <image>: migrate, then the instance, and whether it came up ready.
start() {
  compose "$1" up -d --wait --wait-timeout "${READY_SECONDS}" instance > /dev/null 2>&1 &&
    wait_ready "$1"
}

# after_release <image>: the image is up and recorded (#5115; the header says
# why). `.env` names it, then the timers' guard is asked about the clone as
# this run leaves it. No FAIL here stops the run: it sets NEEDS_YOU, and
# release_done ends the run with it.
NEEDS_YOU=''
after_release() {
  local guard="${OYL_VPS_TEST_ROOT:-}${VPS_RESTIC_GUARD}" said open
  if vps_set_env "${HERE}/.env" OYL_INSTANCE_IMAGE "$1"; then
    pass 'env -- .env names the image that runs'
  else
    printf 'FAIL env -- .env could not be made to name the image that runs, so a docker compose up by hand may start an older one: set OYL_INSTANCE_IMAGE there to the image .deployed names\n'
    NEEDS_YOU=1
  fi
  # A rollback to an image from no tag checked nothing out, so here as well.
  open="$(vps_settle_guarded "${ROOT}" "${HERE}")"
  if [ -n "${open}" ]; then
    printf 'FAIL clone -- others, or a group that is not the clone'"'"'s own, can write to what root reads there, and may have changed it: check the content of each first, then take that write away (chmod go-w): %s\n' "${open}"
    NEEDS_YOU=1
  fi
  # A box with no timers has no guard, and nothing here to say.
  [ -f "${guard}" ] || return 0
  if said="$(bash "${guard}" 2> /dev/null 9>&-)"; then
    pass "backup timers -- their guard takes the clone as it is now"
  else
    said="$(sed -n 's/^FAIL timers -- //p' <<< "${said}" | head -n 1)"
    printf 'FAIL backup timers -- their guard refuses the clone, so no off-box backup, forget or check runs until this is fixed: %s\n' \
      "${said:-it did not say why}"
    NEEDS_YOU=1
  fi
}

# release_done <step> <PASS text>: the run's last line. An image that came from
# no tag (.deployed, just written, records none) has none to deploy again.
release_done() {
  local next='then deploy the tag that is running again'
  [ -n "$(state tag)" ] ||
    next='and check that by hand, since the image that runs came from no tag to deploy again: docs/self-hosting/vps.md section 6.2'
  [ -z "${NEEDS_YOU}" ] ||
    stop "$1 -- the release is up and stays up, but a FAIL above needs you: fix what it names, ${next}"
  pass "$1 -- $2"
}

# the_rest <image> <from>: the backup service and Caddy, Caddy's config
# reloaded, then Alloy (alloy_up). `up` leaves a Caddy whose service did not
# change running; the reload is what makes it read a changed Caddyfile, and
# it drops no socket.
the_rest() {
  compose "$1" up -d backup caddy > /dev/null 2>&1 ||
    stop 'stack -- the backup service or Caddy did not start'
  compose "$1" exec -T caddy caddy reload --config /etc/caddy/Caddyfile \
    --address unix//config/caddy/admin.sock > /dev/null 2>&1 ||
    stop 'caddy -- the config did not reload; see docker compose logs caddy'
  pass 'caddy -- config reloaded, no restart'
  alloy_up "$1" "$2"
}

# alloy_up <image> <from>: Alloy started: `up` creates it, starts a stopped
# one, and recreates it on a new image or changed settings. <from> is the
# commit whose alloy/ the running Alloy read; when that folder differs from
# the one checked out now, or <from> is not known, it is recreated so that it
# reads the new config: Compose does not see a change inside a mounted folder.
# Not a SIGHUP, which Alloy would take as a reload: `docker kill -s` sets
# HasBeenManuallyStopped (and, with no stop signal in the image, cancels the
# restart policy), so the container would stay down after the next reboot.
# --no-deps: the instance and Caddy are up already, and are left alone.
alloy_up() {
  local image="$1" from="$2" recreate=''
  if [ ! -d "${HERE}/secrets-alloy" ]; then
    pass 'alloy -- not started: there is no secrets-alloy/ beside compose.yaml yet; set alerting up (docs/self-hosting/vps.md, section 7.3), then deploy this tag again'
    return 0
  fi
  if [ -z "${from}" ] || ! object_id "${from}" || ! git -C "${HERE}" diff --quiet --end-of-options "${from}" HEAD -- alloy > /dev/null 2>&1; then
    recreate=--force-recreate
  fi
  compose "${image}" up -d --no-deps ${recreate:+"${recreate}"} alloy > /dev/null 2>&1 ||
    stop 'alloy -- Alloy did not start; see docker compose logs alloy'
  if [ -n "${recreate}" ]; then
    pass 'alloy -- started, and recreated to read its config, which changed or was not known'
  else
    pass 'alloy -- started; its config did not change'
  fi
}

# finish <commit>: the tag .deployed records, deployed again. Nothing is built
# and .deployed is not written; the steps after the record run again, and each
# leaves a stack that is already up as it is: the checkout (a later deploy
# refused after its own leaves the clone on its commit), the instance started
# only when it does not answer /ready (compose recreates nothing unchanged),
# then the backup service and Caddy, Caddy's config reloaded, and Alloy, from
# the commit deployed before this one.
finish() {
  local commit="$1" interrupt="$2" image
  image="$(state image)"
  [ -n "${image}" ] || stop 'deploy -- .deployed records that commit but no image; nothing was changed: check .deployed by hand (the image built from a commit is onyourleft-instance:<commit>)'
  # #3869: the image to start is the one built from the verified commit, never
  # another name .deployed may hold: way_back refused any other in the
  # preflight (#3898), as .deployed's commit is this one.
  check_out "${commit}"
  if ready "${image}"; then
    pass 'ready -- the deployed image answers /ready'
  else
    # #3869: starting it again may restart an instance that has rooms in it.
    rides_check "${interrupt}"
    say 'the deployed image does not answer /ready: starting it'
    start "${image}" ||
      stop "ready -- the deployed image did not answer /ready within ${READY_SECONDS} s; see docker compose logs instance, or deploy.sh --rollback"
    pass 'ready -- the deployed image started again and answers /ready'
  fi
  after_release "${image}"
  the_rest "${image}" "$(state previous_commit)"
  release_done deploy 'that tag is already deployed: nothing rebuilt, and the steps after the record run again'
}

# no_tag_allowed: the no-tag rollback's one condition (#3869): this box has
# never recorded a previous tag. Once it has, a previous image with no tag did
# not come from a deploy. The latch fails closed: only a missing key or an
# empty value is unset, and any other value (`yes`, `1 `, anything) is set.
# <step>: the FAIL line's step, `rollback` for --rollback and `way back` for
# a deploy's check of where it would roll back to (#3898).
no_tag_allowed() {
  [ -z "$(state tagged)" ] ||
    stop "$1 -- .deployed records a previous image with no tag, and this box has recorded a signed tag as the previous one before: an image from no tag is gone back to only before that; nothing was changed: check .deployed by hand"
}

# way_back <tag> <commit> <image>: a deploy's checks, in its preflight, of
# what .deployed records as running, which is where the deploy would roll
# back to (#3869, #3898), so that one which does not come up ready never rolls
# back to what they would refuse: the image is the one built from the commit,
# the tag points at the commit, and the commit is on main as last fetched.
# Its FAIL lines say `way back`, not `rollback`: nothing is being rolled back.
# No signature: after a release-key change the tag running is signed by a key
# the new tag may no longer pin, and that must not stop the deploy (--rollback
# checks it: verify_previous). Nothing recorded at all is no way back, and not
# asked.
way_back() {
  local tag="$1" commit="$2" image="$3"
  if [ -z "${tag}" ] && [ -z "${commit}" ]; then
    no_tag_allowed 'way back'
    return 0
  fi
  [ -n "${tag}" ] && [ -n "${commit}" ] ||
    stop 'way back -- .deployed records a commit or a tag without the other, so a deploy that did not come up could not roll back; nothing was changed: check .deployed by hand'
  [ "${image}" = "${IMAGE_REPOSITORY}:${commit}" ] ||
    stop 'way back -- the image .deployed records is not the one built from its commit, so a deploy that did not come up could not roll back to it; nothing was changed: check .deployed by hand'
  hosted_tag "${tag}" &&
    [ "$(git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}^{commit}" 2> /dev/null)" = "${commit}" ] ||
    stop 'way back -- the tag .deployed records does not point at its commit, so a deploy that did not come up could not roll back to it; nothing was changed: check .deployed by hand'
  git -C "${ROOT}" merge-base --is-ancestor "${commit}" refs/remotes/origin/main 2> /dev/null ||
    stop 'way back -- the commit .deployed records is not on main, so a deploy that did not come up could not roll back to it; nothing was changed: check .deployed by hand'
}

# verify_previous <tag> <commit> <image>: --rollback's checks of where
# .deployed says to go back to, before anything stops.
verify_previous() {
  local tag="$1" commit="$2" image="$3" pinned
  if [ -z "${tag}" ] && [ -z "${commit}" ]; then
    # Nothing recorded at all is back_to's refusal to make.
    [ -n "${image}" ] || return 0
    no_tag_allowed rollback
    pass 'rollback -- the previous image was running before deploy.sh first ran; it came from no tag, so there is no signature to check'
    return 0
  fi
  [ -n "${tag}" ] && [ -n "${commit}" ] ||
    stop 'rollback -- .deployed records a previous commit or tag without the other; nothing was changed'
  [ "${image}" = "${IMAGE_REPOSITORY}:${commit}" ] ||
    stop 'rollback -- the previous image recorded is not the one built from the previous commit; nothing was changed'
  command -v gpg > /dev/null 2>&1 || stop 'preflight -- gpg is not installed'
  pinned="$(pinned_fingerprint)" ||
    stop 'trust anchor -- release-key-fingerprint.txt holds no single key fingerprint'
  hosted_tag "${tag}" || stop 'tag -- the previous tag recorded is not a hosted deploy tag'
  verify_local "${tag}" "${pinned}"
  [ "${VERIFIED_COMMIT}" = "${commit}" ] ||
    stop 'rollback -- the previous tag does not point at the previous commit recorded; nothing was changed'
  pass 'rollback -- the previous tag verified again: signed by the pinned release key, its commit on main'
}

# restore_said <output> <snapshot>: why a restore failed and what is in place,
# in the command's own sentence (#5203), or how to see it. Only a line that
# begins as its messages do, and never one with a path in it, or a byte that is
# not printable ASCII once its apostrophes are plain: the rest of the output is
# Compose's, or names what this may not.
restore_said() {
  # Bytes, whatever the caller's locale makes of them.
  local LC_ALL=C line said='' curly=$'\xe2\x80\x99' plain="'"
  while IFS= read -r line; do
    line="${line%$'\r'}"
    line="${line//${curly}/${plain}}"
    case "${line}" in
      */* | *[!\ -~]*) ;;
      'The restore '* | 'Another restore '* | 'The snapshot'* | 'That is not a snapshot'*) said="${line}" ;;
    esac
  done <<< "$1"
  printf '%s' "${said:-The restore gave no reason: restore pre-deploy/$2 by hand to see its whole output.}"
}

# back_to <image> <commit> <snapshot> <tag> <from> <left> <whose>: the
# rollback, by hand or after a deploy that did not come up ready. <from> is
# the commit whose Alloy config is running (alloy_up). <left> says what a
# refusal below leaves (#3986): "nothing was changed" is true only of
# --rollback; after a deploy that did not come up, the new image has been
# started. <whose> says where the snapshot came from (#3998): ".deployed
# names" for --rollback, "this deploy took" for a deploy's own.
back_to() {
  local image="$1" commit="$2" snapshot="$3" tag="$4" from="$5" left="$6" whose="$7" tagged pre_deploy taken report again
  [ -n "${image}" ] || stop 'rollback -- there is no previous image recorded in .deployed'
  # #3869: what .deployed says, checked before anything uses it. Not the
  # image against the commit (#3898): both callers have refused a mismatch
  # already, --rollback in verify_previous and a deploy in way_back, against
  # the same .deployed, so a check here could never fail.
  [ -z "${snapshot}" ] || snapshot_name "${snapshot}" ||
    stop "rollback -- .deployed records a snapshot that is not a snapshot name in the pre-deploy folder; ${left}: check .deployed by hand"
  # #3980: restic.sh removes a pre-deploy snapshot VPS_PRE_DEPLOY_KEEP_DAYS
  # days after it was taken (the privacy policy's 30 days). Checked here,
  # before anything stops. First by the time in its name (#3986), which needs
  # no folder: one that old may be removed by the backup timer at any moment,
  # mid-restore after the instance has stopped. Refused a day before that
  # (VPS_PRE_DEPLOY_ROLLBACK_DAYS, #3998), so a restore that starts has a day
  # to finish before the prune can reach its snapshot. Then, where the ops
  # user can read the folder, that it is still there; where it cannot, the
  # restore below is still the check.
  if [ -n "${snapshot}" ]; then
    if taken="$(vps_snapshot_epoch "${snapshot}")" &&
      [ $(($(date +%s) - taken)) -ge $((VPS_PRE_DEPLOY_ROLLBACK_DAYS * 86400)) ]; then
      stop "rollback -- the pre-deploy snapshot ${whose} was taken ${VPS_PRE_DEPLOY_ROLLBACK_DAYS} days ago or more, within a day of when the backup timer removes it, so it may be removed during the restore; ${left}: docs/self-hosting/vps.md section 6.3"
    fi
    pre_deploy="$(env_value OYL_BACKUP_DIR)"
    pre_deploy="${pre_deploy:+${pre_deploy}/pre-deploy}"
    if [ -n "${pre_deploy}" ] && [ -d "${pre_deploy}" ] && [ -r "${pre_deploy}" ] && [ -x "${pre_deploy}" ] &&
      [ ! -d "${pre_deploy}/${snapshot}" ]; then
      stop "rollback -- the pre-deploy snapshot ${whose} is gone (one is removed ${VPS_PRE_DEPLOY_KEEP_DAYS} days after the deploy); ${left}: docs/self-hosting/vps.md section 6.3"
    fi
  fi
  # What does the same restore again (#5203): --rollback, while .deployed names
  # this snapshot. After a deploy's own rollback it names an older one.
  again='run deploy.sh --rollback again'
  [ "${snapshot}" = "$(state snapshot)" ] || again="restore pre-deploy/${snapshot} by hand"
  tagged="$(state tagged)"
  docker image inspect "${image}" > /dev/null 2>&1 || stop 'rollback -- the previous image is no longer on this box'
  if [ -n "${commit}" ]; then
    check_out "${commit}"
  fi
  # The backup service too: it must not open the database while a restore
  # replaces it.
  compose "${image}" stop instance backup > /dev/null 2>&1 || true
  if [ -n "${snapshot}" ]; then
    report="$(compose "${image}" run --rm --no-deps --entrypoint node backup \
      src/operator/cli.ts restore "/backups/pre-deploy/${snapshot}" --force 2>&1)" ||
      stop "rollback -- the pre-deploy snapshot did not restore. $(restore_said "${report}" "${snapshot}") Do not start the instance before a restore has finished: put that right, then ${again} (docs/operating-an-instance.md, \"Restore\")"
    # Nothing of the report is printed but this (#5164): they are riders' files.
    case "${report}" in
      *'"oldFilesLeft":true'*)
        pass 'rollback -- the files the snapshot replaced could not all be removed: remove blobs.replaced in the data volume by hand; the next restore tries that first, and stops if it cannot (docs/operating-an-instance.md, "Restore")'
        ;;
    esac
    # A restore ends by rotating the instance's encryption key (#1189, ADR
    # 0047 D-5), in the one service that holds the secrets.
    if compose "${image}" run --rm --no-deps -T instance node \
      src/operator/cli.ts instance-key rotate > /dev/null 2>&1; then
      pass 'rollback -- the pre-deploy snapshot restored and the instance key rotated'
    else
      pass 'rollback -- the pre-deploy snapshot restored; the key rotation did not complete (no keys, or no secret, or a failure): rotate by hand, docs/operating-an-instance.md, "The instance'"'"'s keys"'
    fi
  fi
  start "${image}" || stop 'rollback -- the previous image did not come back ready either; see docker compose logs instance'
  # Recorded before the rest, as a deploy is: the rollback has happened, so a
  # FAIL in the_rest (Caddy, Alloy) leaves .deployed naming what runs. A second
  # --rollback then finds no previous image and restores nothing again, and
  # the tag gone back to, deployed again, finishes the last steps (finish).
  write_state "tag=${tag}" "commit=${commit}" "image=${image}" 'previous=' 'previous_tag=' \
    'previous_commit=' 'snapshot=' "tagged=${tagged}"
  after_release "${image}"
  the_rest "${image}" "${from}"
  release_done rollback "the previous image is ready, in $(elapsed) s"
}

# --- main ---------------------------------------------------------------------

main() {
  local mode='' tag='' interrupt='' pinned commit image previous previous_tag previous_commit
  local snapshot='' taken caller_umask missing tagged
  # No write for the group or others on anything made from here (#5115): the
  # caller's umask, with those bits added.
  umask "$(printf '%04o' $((8#$(umask) | 8#22)))"
  caller_umask="$(umask)"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --rollback) mode=rollback ;;
      --interrupt-rides) interrupt=1 ;;
      -*) usage ;;
      *)
        [ -z "${tag}" ] || usage
        tag="$1"
        ;;
    esac
    shift
  done
  if [ "${mode}" = rollback ]; then
    [ -z "${tag}" ] || usage
  else
    [ -n "${tag}" ] || usage
  fi

  [ -f "${HERE}/.env" ] || stop 'preflight -- no .env beside compose.yaml: copy instance.env.example and fill it in'
  [ -d "${HERE}/secrets" ] ||
    stop 'preflight -- no secrets/ beside compose.yaml, owned by uid 1000 (docs/self-hosting/vps.md)'
  missing="$(required_unset "${HERE}/compose.yaml")"
  [ -z "${missing}" ] ||
    stop "preflight -- .env beside compose.yaml gives no value for ${missing}: instance.env.example says what each is"
  [ "${mode}" = rollback ] || security_txt_preflight
  ROOT="$(git -C "${HERE}" rev-parse --show-toplevel 2> /dev/null)" ||
    stop 'preflight -- deploy.sh runs from a clone of the repository'
  ! unsafe_clone_config ||
    stop "preflight -- the clone's git config defines a filter, an include, a remote's upload-pack or receive-pack, an alternateRefsCommand, a recentObjectsHook, a protocol setting or an alias, which could run a program: do the checks of docs/self-hosting/vps.md section 6.3, step 2 first, then remove it (git --no-pager config --list --show-origin names it); nothing was changed"
  command -v flock > /dev/null 2>&1 || stop 'preflight -- flock is not installed (util-linux)'
  docker info > /dev/null 2>&1 ||
    stop 'preflight -- Docker cannot be reached: run deploy.sh as sudo -g docker bash apps/instance/deploy/vps/deploy.sh (docs/self-hosting/vps.md, section 6.2)'
  compose_reads_env "$(running_image)" compose.yaml
  # Fd 9 stays open, and the lock held, until this process ends. Made
  # owner-only: any account that can open it can take the lock.
  umask 077
  exec 9>> "${LOCK}" || stop 'lock -- the lock file beside .deployed could not be opened'
  umask "${caller_umask}"
  # The umask makes a new file owner-only; one an earlier run left otherwise
  # is made so here (#3869).
  chmod 600 "${LOCK}" 2> /dev/null ||
    stop 'lock -- the lock file beside .deployed could not be made owner-only'
  flock -n 9 ||
    stop 'lock -- another deploy.sh, or a restic.sh build, is running on this box; wait for it to end, then read .deployed'

  state_ids
  save_running_compose
  # #3898: what .deployed records as the way back, checked before the tag is
  # fetched, built or anything else is done, so a bad .deployed is found now
  # and not minutes in. A rollback checks it its own way (verify_previous).
  if [ "${mode}" != rollback ] && [ -n "$(state image)$(state tag)$(state commit)" ]; then
    way_back "$(state tag)" "$(state commit)" "$(state image)"
  fi

  if [ "${mode}" = rollback ]; then
    verify_previous "$(state previous_tag)" "$(state previous_commit)" "$(state previous)"
    rides_check "${interrupt}"
    back_to "$(state previous)" "$(state previous_commit)" "$(state snapshot)" "$(state previous_tag)" \
      "$(state commit)" 'nothing was changed' '.deployed names'
    exit 0
  fi

  local tool
  for tool in gpg docker trivy jq cosign regctl python3 zstd; do
    command -v "${tool}" > /dev/null 2>&1 || stop "preflight -- ${tool} is not installed"
  done

  pinned="$(pinned_fingerprint)" ||
    stop 'trust anchor -- release-key-fingerprint.txt holds no single key fingerprint'
  pass 'trust anchor -- one release key fingerprint pinned'

  verify_tag "${tag}" "${pinned}"
  commit="${VERIFIED_COMMIT}"
  [ -n "${commit}" ] || stop 'tag -- not verified'
  # The same commit again is no new deploy: rebuilding it would record it as
  # its own previous image and lose the way back. It finishes the one recorded.
  # After verify_tag, never before: a tag is trusted only once it passed.
  if [ "${commit}" = "$(state commit)" ]; then
    finish "${commit}" "${interrupt}"
    exit 0
  fi
  not_backwards "${commit}" "$(state commit)"

  RESTORE="$(state commit)"
  RESTORE_SAYS='the clone is back on the commit that is running'
  if [ -z "${RESTORE}" ]; then
    RESTORE="$(git -C "${ROOT}" rev-parse --verify --quiet HEAD)"
    RESTORE_SAYS='the clone is back where it was; no deploy is recorded'
  fi
  check_out "${commit}"
  missing="$(required_unset "${HERE}/compose.yaml")"
  [ -z "${missing}" ] ||
    stop "preflight -- the tag's compose.yaml needs a value in .env for ${missing}: instance.env.example says what each is"
  image="${IMAGE_REPOSITORY}:${commit}"
  compose_reads_env "$(running_image)" "the tag's compose.yaml"
  build_and_scan "${commit}" "${image}"

  previous="$(state image)"
  previous_tag="$(state tag)"
  previous_commit="$(state commit)"

  rides_check "${interrupt}"
  # .deployed records nothing (way_back read it in the preflight), but an
  # instance is running: it came from no tag, and is the way back only while
  # the box has never recorded a tag.
  if [ -z "${previous}" ] && [ -n "${RUNNING}" ]; then
    previous="$(docker inspect --format '{{.Config.Image}}' "${RUNNING}" 2> /dev/null)" || previous=''
    [ -z "${previous}" ] || no_tag_allowed 'way back'
  fi

  # A `ps` that failed (and --interrupt-rides) may hide a running instance,
  # and one that lists nothing may be an instance stopped by hand: snapshot
  # whenever there is a previous image, and stop if that fails. With no
  # previous image and a `ps` that failed, there is nothing to take it with.
  if [ -z "${previous}" ] && [ -n "${PS_FAILED}" ]; then
    stop 'snapshot -- docker compose could not say what is running and .deployed records no image, so no pre-deploy snapshot can be taken: nothing was changed'
  fi
  if [ -n "${previous}" ]; then
    taken="$(running_compose "${previous}" run --rm --no-deps --entrypoint node backup \
      src/operator/cli.ts backup /backups/pre-deploy --keep 3 2> /dev/null)" ||
      stop 'snapshot -- the pre-deploy snapshot failed, so nothing was changed'
    snapshot="$(printf '%s' "${taken}" | sed -n 's/.*"snapshot":"[^"]*\/\(snapshot-[^"]*\)".*/\1/p')"
    snapshot_name "${snapshot}" || stop 'snapshot -- the pre-deploy snapshot named no snapshot, so nothing was changed'
    pass 'snapshot -- taken before anything changed'
  fi

  say 'starting the new image'
  if ! start "${image}"; then
    printf 'FAIL ready -- the new image did not answer /ready within %s s\n' "${READY_SECONDS}"
    if [ -n "${previous}" ]; then
      back_to "${previous}" "${previous_commit}" "${snapshot}" "${previous_tag}" "${previous_commit}" \
        'the new image did not come up and nothing was rolled back: the instance is as the failed deploy left it' \
        'this deploy took'
    elif compose "${image}" stop instance > /dev/null 2>&1; then
      # #3869: nothing to go back to, so nothing is left running that never came up.
      pass 'stop -- the new image is stopped: there is no previous image to go back to'
    else
      printf 'FAIL stop -- the new image could not be stopped: run docker compose stop instance by hand\n'
    fi
    restore_checkout
    exit 1
  fi
  # The new image is what runs now: its commit stays checked out.
  RESTORE=''
  pass 'ready -- the new image answers /ready'
  # Recorded before the rest, so a Caddy that does not come up still leaves
  # a rollback to the image before.
  tagged="$(state tagged)"
  [ -z "${previous_tag}" ] || tagged=1
  write_state "tag=${tag}" "commit=${commit}" "image=${image}" "previous=${previous}" \
    "previous_tag=${previous_tag}" "previous_commit=${previous_commit}" "snapshot=${snapshot}" \
    "tagged=${tagged}"
  after_release "${image}"
  the_rest "${image}" "${previous_commit}"
  release_done deploy "done, in $(elapsed) s"
}

main "$@"
exit $?
