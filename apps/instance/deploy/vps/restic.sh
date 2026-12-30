#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# restic.sh -- the hosted box's off-box backup (#3731, epic #3507): the local
# snapshots the `backup` service takes, encrypted by restic, to Backblaze B2
# over its S3 API.
#
#   sudo bash restic.sh build            # build the restic image, once per deploy
#   sudo bash restic.sh init             # make the repository, once
#   sudo bash restic.sh backup           # every 6 hours, from a systemd timer
#   sudo bash restic.sh forget           # every 6 hours: forget by the retention, and prune
#   sudo bash restic.sh check            # weekly: check, reading a part of the data
#   sudo bash restic.sh install-timers   # write and enable the three timers
#
# Run on the box, as root (it runs Docker), from the deploy folder's clone.
# One PASS or FAIL line per step on stdout, and nothing else there: no
# repository, bucket, key, URL or snapshot id. restic's own output goes to
# stderr, which the systemd journal on the box keeps, and is never quoted in a
# pull request (the hosted deploy rules, section 6). `build` sends the CVE
# scan's findings there too.
#
# Every credential is a FILE in `secrets-restic/` beside this script (git
# ignores it; REL003 refuses it), uid 1000, mode 0600:
#
#   repository        s3:https://<the bucket's S3 endpoint>/<bucket>
#   restic-password   the repository's password (also in the password manager)
#   b2-credentials    the B2 key, as an AWS shared-credentials file:
#                       [default]
#                       aws_access_key_id = <key id>
#                       aws_secret_access_key = <application key>
#   ping-backup       the healthchecks.io ping URL of the 6-hourly backup
#   ping-forget       ... of the forget and prune, every 6 hours
#   ping-check        ... of the weekly check
#
# restic reads the first three inside its container; the ping URLs are read
# here, by the host, because the image has no shell and no curl (vps_ping in
# lib.sh keeps each URL out of every process's arguments).
#
# The schedules are host systemd timers (install-timers), because the image
# has no shell for a loop: every 6 hours `backup`, then a ping on success;
# half an hour after each backup `forget --prune`, then its ping; weekly
# `check --read-data-subset=5%`, then its ping. A missed run is a missed ping,
# and healthchecks.io says so. Each timer first runs a guard that install-timers
# writes outside the clone (root's), which refuses to run this clone as root
# unless it is owned by root or by the user who owned it at install, and no one
# else can write to it.
#
# WHAT IS COPIED: the NEWEST complete local snapshot only. The older local
# ones (a day of them), `pre-deploy/` (deploy.sh's rollback aid) and a
# `.partial-*` still being written are excluded, so data erased from the
# instance stops being copied within one local interval. A
# restic snapshot is tagged complete only after restic exited 0; one restic
# left incomplete (exit 3, a file it could not read) stays untagged, and
# check.sh's age line and the restore drill use tagged snapshots only.
#
# THE RETENTION is the RESTIC_KEEP_DAYS setting below; the docs' bounds are
# worked from it (docs/self-hosting/vps.md section 8.3).
#
# PRE-DEPLOY SNAPSHOTS (#3980): `backup` first removes each one in
# `pre-deploy/` taken VPS_PRE_DEPLOY_KEEP_DAYS (21, lib.sh) days ago or more,
# by the time in its name, a partial one too, before anything else it checks:
# deploy.sh keeps the last three by count however old, and with rare deploys
# they would hold erased data for months. lib.sh works the 30-day bound out.
# A prune that fails is a FAIL line, and so (#3986) is a listing of
# pre-deploy/ that fails and an entry in it that cannot be dated, which is
# left; the backup still runs, and its check is not pinged, so a prune that
# keeps failing is a missed ping.
#
# ONE BUILD AT A TIME (#5110): `build` holds deploy.sh's own lock, the flock(1)
# on `.deployed.lock` beside this file, from before it reads `.deployed` until
# it ends. A deploy checks out other files under a build that is reading them,
# and two builds would each write `.env`. Whichever of the two scripts finds it
# held stops at once with a FAIL. The kernel drops it when the run ends, however
# it ends. A `docker buildx build` can outlive a run that was killed, and holds
# no lock, so each run's working image name is its own (#5159): what the next
# run checks and names is what that run built. `build` never removes another
# run's working image, which may be in use; the guide's section 6.2 says how.
#
# OYL_VPS_TEST_ROOT is for the suite (restic.test.sh) and empty on the box: a
# directory standing in for `/`.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=apps/instance/deploy/vps/lib.sh
. "${HERE}/lib.sh"

R="${OYL_VPS_TEST_ROOT:-}"
ROOT="$(cd "${HERE}/../../../.." && pwd)"
SECRETS="${HERE}/secrets-restic"
DOCKERFILE="${HERE}/restic/Dockerfile"
IMAGE_REPOSITORY='onyourleft-restic'
# ---- THE RETENTION: one setting (owner decision of 2026-12-06) ---------------
# Every snapshot of the last day, and the newest of each day for this many
# days. Both are counted back from the NEWEST snapshot, which is restic's rule,
# so they hold while backups run; a missed backup is a missed ping.
RESTIC_KEEP_DAYS=7
RETENTION=(--keep-within 1d --keep-within-daily "${RESTIC_KEEP_DAYS}d")
# B2's half, set by hand on the bucket (docs/self-hosting/vps.md section 8.1):
# its lifecycle rule deletes a file VPS_B2_HIDDEN_DAYS (21, lib.sh) days after
# it is hidden, which is the window in which files a stolen key hid can be
# un-hidden. check.sh --inside reads the rule back from B2 and FAILs a longer
# one or none. With `forget` every 6 hours, data erased from the instance is
# off the box for at most 29 days and 18 hours: up to 6 hours until a newer
# local snapshot replaces the one holding it, up to 7 days and 12 hours in the
# restic set, VPS_B2_HIDDEN_DAYS hidden, and up to a day for B2's daily
# lifecycle run. That is inside the privacy policy's 30 days. The prune runs
# with `--max-unused 0`: restic's default (5%) leaves a partly-used pack alone,
# so chunks of erased data could outlive the bound; 0 repacks them all.
# -------------------------------------------------------------------------------
# The share of the data each weekly `check` reads: a random 5%, not a rotation,
# so about half of it has been read after a quarter and about 93% after a year.
CHECK_SUBSET='5%'
# Two uploads at a time: restic.compose.yaml's /tmp holds two packs.
CONNECTIONS=(-o s3.connections=2)
# A command that finds the repository locked by another waits this long.
LOCK_WAIT=(--retry-lock 30m)
# deploy.sh's lock file, which it makes on its first run.
LOCK="${HERE}/.deployed.lock"
WORK=''
# The working name of the image `build` is making, while there may be one.
CANDIDATE=''

# `build` holds the lock on fd 9, closed for every git and docker call and for
# each script it runs, as deploy.sh does: a process they leave behind would
# otherwise hold the lock after this run ends. In a subshell, because bash 3.2
# (a Mac's, for the suite) gives what `command` starts a copy of fd 9 (#5159).
git() { (exec git "$@") 9>&-; }
docker() { (exec docker "$@") 9>&-; }

# On every way out: the work directory, and the build's working name (#5110).
# A refused image has no other name, so it leaves the disk; one that passed
# keeps the name `.env` holds.
on_exit() {
  [ -z "${CANDIDATE}" ] || docker image rm "${CANDIDATE}" > /dev/null 2>&1
  [ -z "${WORK}" ] || rm -rf "${WORK}"
}
trap on_exit EXIT

pass() { printf 'PASS %s\n' "$1"; }
stop() {
  printf 'FAIL %s\n' "$1"
  exit 1
}
seconds_since() { printf '%s' "$(($(date +%s) - $1))"; }

usage() {
  printf 'usage: restic.sh build | init | backup | forget | check | install-timers\n' >&2
  exit 2
}

# credentials_present: the three files restic reads, before a container is
# started for nothing.
credentials_present() {
  local file
  for file in repository restic-password b2-credentials; do
    [ -s "${SECRETS}/${file}" ] || stop "credentials -- secrets-restic/${file} is missing or empty (docs/self-hosting/vps.md section 8.2)"
  done
}

# clear_leftovers: a restic container a killed run left behind (a reboot, an
# OOM kill), removed with its anonymous /tmp volume, so the packs it held do
# not stay on the disk. A running one, another timer's, is left alone.
clear_leftovers() {
  local ids
  ids="$(docker ps -aq --filter "label=com.docker.compose.project=onyourleft-restic" \
    --filter status=exited --filter status=created --filter status=dead 2> /dev/null)"
  [ -z "${ids}" ] && return 0
  # shellcheck disable=SC2086 # one container id a word
  docker rm -v ${ids} > /dev/null 2>&1 || true
}

# run_restic <step> <ping file or ''> <restic args...>: one restic command;
# its PASS line with the time it took, then its check's ping.
run_restic() {
  local step="$1" ping="$2" started
  shift 2
  credentials_present
  clear_leftovers
  started="$(date +%s)"
  vps_restic "${HERE}" "$@" >&2 || stop "${step} -- restic failed; its own output is on stderr (from a timer, in the journal)"
  pass "${step} -- done in $(seconds_since "${started}") s"
  [ -z "${ping}" ] || ping_check "${step}" "${ping}"
}

# ping_check <step> <ping file>
ping_check() {
  vps_ping "${SECRETS}/$2" || stop "$1 -- done, but its check could not be pinged (secrets-restic/$2)"
  pass "$1 -- its check pinged"
}

# env_value <name>: the name's value in `.env` beside this file, or nothing.
env_value() { sed -n "s/^$1=//p" "${HERE}/.env" 2> /dev/null | tail -n 1; }

# prune_pre_deploy <the snapshot folder>: removes from its pre-deploy/ every
# snapshot, and partial snapshot, whose name says it was taken
# VPS_PRE_DEPLOY_KEEP_DAYS days ago or more. Root removes in a folder uid 1000
# writes, so pre-deploy/ must be a real folder, and the names are removed from
# inside it, once it is checked to be the folder meant, never through a path a
# symlink could redirect. False, after a FAIL line, when one may still be
# there (#3986): one could not be removed; the folder could not be listed; or
# an entry could not be dated (a name the backup command does not write, a
# time it could not have written, such as 30 February or one still ahead of
# the clock, or anything that is not a folder). Such an entry is left, since
# root does not remove what it cannot identify, but the 30-day bound no
# longer holds for it, so it is a FAIL and the check is not pinged.
# Where the shell is, it asks the kernel, with the external /bin/pwd -P
# (#4148): bash's builtin `pwd -P` resolves the path `cd` stored, so
# pre-deploy/ swapped for a symlink and back between the cd and the check
# would pass the check while the shell sits in the symlink's target. Its
# output is compared with an x printed after it (#4258): `$(...)` drops
# trailing newlines, so a sibling folder named pre-deploy and a newline
# would otherwise compare equal to pre-deploy.
prune_pre_deploy() {
  local base folder name taken now old=() left=0 undated=0 listed='' status=0
  base="$(cd -P -- "$1" 2> /dev/null && pwd -P)" || {
    printf 'FAIL pre-deploy -- the snapshot folder could not be read\n'
    return 1
  }
  folder="${base}/pre-deploy"
  if [ -L "${folder}" ]; then
    printf 'FAIL pre-deploy -- pre-deploy/ is a symlink, not a folder: nothing was removed\n'
    return 1
  fi
  if [ ! -e "${folder}" ]; then
    pass 'pre-deploy -- no pre-deploy/ folder yet: nothing to remove'
    return 0
  fi
  # A plain file, or anything else that is not a folder (#3998): not "none
  # yet", since what is there is not the folder meant and nothing was pruned.
  if [ ! -d "${folder}" ]; then
    printf 'FAIL pre-deploy -- pre-deploy is not a folder: nothing was removed\n'
    return 1
  fi
  now="$(date +%s)"
  # NUL-separated, so a name holding a newline is one name. Every name find
  # prints starts `./`; the record `listed` comes last, and only when the
  # cd, the check that it is the folder meant and the find all succeeded, so
  # a listing that failed is a FAIL below and never reads as "none".
  while IFS= read -r -d '' name; do
    if [ "${name}" = listed ]; then
      listed=1
      continue
    fi
    name="${name#./}"
    if [ ! -L "${folder}/${name}" ] && [ -d "${folder}/${name}" ] &&
      taken="$(vps_snapshot_epoch "${name#.partial-}")" && [ "${taken}" -le "${now}" ]; then
      [ $((now - taken)) -ge $((VPS_PRE_DEPLOY_KEEP_DAYS * 86400)) ] && old+=("${name}")
    else
      undated=$((undated + 1))
    fi
  done < <(cd -P -- "${folder}" 2> /dev/null && [ "$(/bin/pwd -P; printf x)" = "${folder}"$'\n'x ] &&
    find . -mindepth 1 -maxdepth 1 -print0 2> /dev/null && printf 'listed\0')
  if [ "${#old[@]}" -gt 0 ]; then
    # Removed, then read back, in one subshell inside the folder checked to
    # be the one meant (#3998): what is still there failed, whatever rm said.
    # Never read back through the path, which a symlink swapped in since the
    # check would send somewhere else. No count (the check failed, so rm was
    # skipped) is every one left.
    left="$(cd -P -- "${folder}" 2> /dev/null && [ "$(/bin/pwd -P; printf x)" = "${folder}"$'\n'x ] || exit 1
      rm -rf -- "${old[@]}" > /dev/null 2>&1
      n=0
      for name in "${old[@]}"; do
        [ ! -e "${name}" ] && [ ! -L "${name}" ] || n=$((n + 1))
      done
      printf '%s\n' "${n}")"
    [[ "${left}" =~ ^[0-9]+$ ]] || left="${#old[@]}"
    if [ "${left}" -gt 0 ]; then
      printf 'FAIL pre-deploy -- %s of %s snapshot(s) taken %s days ago or more could not be removed\n' \
        "${left}" "${#old[@]}" "${VPS_PRE_DEPLOY_KEEP_DAYS}"
      status=1
    else
      pass "pre-deploy -- ${#old[@]} snapshot(s) taken ${VPS_PRE_DEPLOY_KEEP_DAYS} days ago or more removed"
    fi
  elif [ -n "${listed}" ]; then
    pass "pre-deploy -- none taken ${VPS_PRE_DEPLOY_KEEP_DAYS} days ago or more"
  fi
  if [ -z "${listed}" ]; then
    printf 'FAIL pre-deploy -- pre-deploy/ could not be listed, so one taken %s days ago or more may still be there\n' \
      "${VPS_PRE_DEPLOY_KEEP_DAYS}"
    status=1
  fi
  if [ "${undated}" -gt 0 ]; then
    printf 'FAIL pre-deploy -- %s item(s) in pre-deploy/ could not be dated as a snapshot and were left: docs/self-hosting/vps.md section 8\n' \
      "${undated}"
    status=1
  fi
  return "${status}"
}

# backup: the pre-deploy prune; then the newest complete local snapshot, and
# nothing else of /backups; then the restic snapshot is tagged complete, then
# the ping.
backup() {
  local dir name names=() newest taken started status id pruned=1
  dir="$(env_value OYL_BACKUP_DIR)"
  [ -n "${dir}" ] && [ -d "${R}${dir}" ] ||
    stop 'backup -- .env names no snapshot folder (OYL_BACKUP_DIR) on this box'
  # First, so neither missing credentials nor a stalled backup service keeps
  # an old pre-deploy snapshot on the box.
  prune_pre_deploy "${R}${dir}" || pruned=''
  credentials_present
  # NUL-separated (#3877): read a line at a time, a name holding a newline
  # posed as its first line, a folder that is not there, so restic copied
  # nothing of /backups and the run was still tagged and pinged.
  while IFS= read -r -d '' name; do
    name="${name#./}"
    # The names the backup service writes; anything else, a newline in it
    # included, is not one, and a name goes into an --exclude pattern below.
    [[ "${name}" =~ ^snapshot-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9-]+Z$ ]] || continue
    names+=("${name}")
  done < <(cd "${R}${dir}" 2> /dev/null && find . -mindepth 1 -maxdepth 1 -type d -name 'snapshot-*' -print0 | LC_ALL=C sort -z)
  [ "${#names[@]}" -gt 0 ] || stop 'backup -- the snapshot folder holds no complete local snapshot yet'
  newest="${names[${#names[@]} - 1]}"
  # A stalled backup service leaves the same old snapshot newest: copying it
  # again would keep every ping green while nothing new is backed up.
  taken="$(vps_snapshot_epoch "${newest}")" || stop 'backup -- the newest local snapshot has a name the backup service does not write'
  [ $(($(date +%s) - taken)) -lt "${VPS_LOCAL_SNAPSHOT_MAX_AGE_SECONDS}" ] ||
    stop 'backup -- the newest local snapshot is over 7 hours old: the backup service has stopped (docker compose ps backup)'
  # And not one named in the future (#3877), which would sort newest for
  # good: the lower bound check.sh's local-snapshot line has, lib.sh's
  # VPS_CLOCK_SKEW_SECONDS of clock skew and no more.
  [ $(($(date +%s) - taken)) -gt "-${VPS_CLOCK_SKEW_SECONDS}" ] ||
    stop 'backup -- the newest local snapshot is dated ahead of the clock, so it is not one the backup service took: docs/self-hosting/vps.md section 8'
  WORK="$(mktemp -d)" || stop 'backup -- could not make a work directory'
  clear_leftovers
  started="$(date +%s)"
  # Everything in /backups is left out, then the newest snapshot is let back
  # in (restic's `!` pattern): an older snapshot, pre-deploy/, a partial one
  # or anything else someone put in the folder is never copied. Anchored, so
  # a folder named pre-deploy inside the snapshot is kept. pre-deploy/ is
  # also named on its own, so no later pattern can let it back in.
  vps_restic "${HERE}" backup --quiet --json "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" --host "${VPS_RESTIC_HOST}" \
    --exclude '/backups/*' --exclude "!/backups/${newest}" --exclude /backups/pre-deploy /backups \
    > "${WORK}/summary"
  status=$?
  cat "${WORK}/summary" >&2
  # Exit 3 left a snapshot with some files unread. It stays untagged.
  [ "${status}" -eq 0 ] ||
    stop "backup -- restic failed (exit ${status}); any snapshot it left is not tagged complete, and its own output is on stderr (from a timer, in the journal)"
  id="$(grep '"message_type":"summary"' "${WORK}/summary" | grep -oE '"snapshot_id":"[0-9a-f]{64}"' | tail -n 1 | cut -d '"' -f 4)"
  [ -n "${id}" ] || stop 'backup -- restic named no snapshot'
  vps_restic "${HERE}" tag --quiet "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" --add "${VPS_RESTIC_COMPLETE_TAG}" "${id}" >&2 ||
    stop 'backup -- the snapshot could not be tagged complete, so nothing will use it'
  pass "backup -- done in $(seconds_since "${started}") s"
  [ -n "${pruned}" ] || stop 'backup -- done, but pre-deploy/ was not pruned (the FAIL above), so its check is not pinged'
  ping_check backup ping-backup
}

# forget: the retention over the snapshots tagged complete only, so one restic
# left incomplete never counts as a day's snapshot or as the newest. Those
# untagged ones are never kept: each is forgotten by its id once it is over 6
# hours old (a younger one may be a backup between its end and its tag), and
# the prune that follows removes their data with the rest.
forget() {
  local json line time='' id ids=() now
  credentials_present
  clear_leftovers
  json="$(vps_restic "${HERE}" snapshots --json --quiet --no-lock --host "${VPS_RESTIC_HOST}" --tag '' 2> /dev/null)" ||
    stop 'forget -- restic could not list the incomplete snapshots; its own output is in the journal'
  now="$(date +%s)"
  while IFS= read -r line; do
    case "${line}" in
      '"time":'*)
        line="${line#\"time\":\"}"
        time="$(vps_iso_epoch "${line%\"}")" || time=''
        ;;
      '"id":'*)
        id="${line:6:64}"
        [ -n "${time}" ] && [ $((now - time)) -gt 21600 ] && ids+=("${id}")
        time=''
        ;;
    esac
  done < <(grep -oE '"time":"[^"]+"|"id":"[0-9a-f]{64}"' <<< "${json}")
  if [ "${#ids[@]}" -gt 0 ]; then
    vps_restic "${HERE}" forget --quiet "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" "${ids[@]}" >&2 ||
      stop 'forget -- the incomplete snapshots could not be forgotten'
    pass "forget -- ${#ids[@]} incomplete snapshot(s) forgotten"
  fi
  run_restic forget ping-forget forget --quiet "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" \
    --host "${VPS_RESTIC_HOST}" --tag "${VPS_RESTIC_COMPLETE_TAG}" "${RETENTION[@]}" --prune --max-unused 0
}

# --- build --------------------------------------------------------------------

# The source tarball's version and SHA-256, read from the Dockerfile, which
# pins both: one place to change them.
source_version() { sed -n 's/^COPY restic-\([0-9][0-9.]*\)\.tar\.gz .*/\1/p' "${DOCKERFILE}" | head -n 1; }
source_sha256() { sed -n "s/^RUN printf '%s  %s\\\\n' \([0-9a-f]\{64\}\) .*/\1/p" "${DOCKERFILE}" | head -n 1; }

sha256_of() {
  if command -v sha256sum > /dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  else
    shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

# hold_lock: fd 9 stays open, and the lock held, until this process ends.
# Opened to read, so that root never makes the file: a root-owned one would
# shut the ops user's deploy.sh out. A symbolic link is not the file deploy.sh
# makes, and could name another that no deploy.sh holds.
hold_lock() {
  command -v flock > /dev/null 2>&1 || stop 'build -- flock is not installed (util-linux)'
  [ ! -L "${LOCK}" ] ||
    stop 'build -- .deployed.lock is a symbolic link, not the file deploy.sh makes; remove the link, and the next deploy.sh makes the file'
  [ -f "${LOCK}" ] ||
    stop 'build -- there is no .deployed.lock to hold, which deploy.sh makes; deploy a signed tag first'
  exec 9< "${LOCK}" || stop 'build -- .deployed.lock could not be opened'
  flock -n 9 ||
    stop 'build -- another restic.sh build, or a deploy.sh, is running on this box; wait for it to end, then run build again'
}

build() {
  local deployed head version sha base bases image document vex=()
  hold_lock
  # Only at the commit deploy.sh verified: its signed tag is the only way code
  # reaches the box, and that includes the Dockerfile this builds.
  deployed="$( [ -f "${HERE}/.deployed" ] && sed -n 's/^commit=//p' "${HERE}/.deployed" | head -n 1)"
  head="$(git -C "${ROOT}" rev-parse HEAD 2> /dev/null)"
  [ -n "${deployed}" ] && [ "${head}" = "${deployed}" ] ||
    stop 'build -- the checkout is not the commit deploy.sh verified; deploy a signed tag first'
  [ -z "$(git -C "${ROOT}" status --porcelain --untracked-files=no 2> /dev/null)" ] ||
    stop 'build -- the clone has changes to tracked files; it builds the verified commit exactly'
  # Refused now and not after the whole build: the last step replaces the file,
  # and would leave the one the link names as it was.
  [ ! -L "${HERE}/.env" ] ||
    stop 'build -- .env is a symbolic link, and build replaces .env whole, so it would not reach the file the link names; put the file itself there'
  pass 'build -- the checkout is the commit deploy.sh verified'

  version="$(source_version)"
  sha="$(source_sha256)"
  [ -n "${version}" ] && [ -n "${sha}" ] || stop 'source -- restic/Dockerfile pins no source tarball and SHA-256'
  WORK="$(mktemp -d)" || stop 'build -- could not make a work directory'
  # The build context is this folder and holds the tarball alone.
  mkdir "${WORK}/context"
  curl -fsSL --proto '=https' --tlsv1.2 --max-time 600 -o "${WORK}/context/restic-${version}.tar.gz" \
    "https://github.com/restic/restic/releases/download/v${version}/restic-${version}.tar.gz" 2> /dev/null 9>&- ||
    stop 'source -- the release tarball could not be fetched'
  [ "$(sha256_of "${WORK}/context/restic-${version}.tar.gz")" = "${sha}" ] ||
    stop 'source -- the tarball is not the one restic/Dockerfile pins'
  pass 'source -- the tarball matches its pinned SHA-256'

  # Every FROM image, in order: the compiler, then the final base.
  bases="$(awk 'tolower($1) == "from" { for (i = 2; i <= NF; i++) if ($i !~ /^--/) { print $i; break } }' "${DOCKERFILE}")"
  base="$(tail -n 1 <<< "${bases}")"
  [ -n "${base}" ] || stop 'base image -- restic/Dockerfile names none'
  # The compiler makes the binary, so its signature is checked here too; its
  # VEX document is not kept, since it speaks for the compiler image only.
  while IFS= read -r image; do
    [ -n "${image}" ] && [ "${image}" != "${base}" ] || continue
    bash "${ROOT}/scripts/verify-dhi-image.sh" "${image}" > /dev/null 2>&1 9>&- ||
      stop 'compiler image -- the Docker Hardened Image did not verify'
    pass 'compiler image -- verified'
  done <<< "${bases}"
  bash "${ROOT}/scripts/verify-dhi-image.sh" --vex-dir "${WORK}/vex" "${base}" > /dev/null 2>&1 9>&- ||
    stop 'base image -- the Docker Hardened Image did not verify'
  pass 'base image -- verified, and its VEX document kept'

  image="${IMAGE_REPOSITORY}:${head:0:12}"
  # Built under a name of its own, and given the one `.env` may already hold
  # (a second build at this commit) only when every check has passed, so the
  # timers never run an image that was refused (#5099). on_exit takes this
  # name away, whether they pass or not. It ends in the random letters of this
  # run's work directory, so no two runs share one (#5159).
  CANDIDATE="${image}-candidate-${WORK##*.}"
  BUILDX_METADATA_PROVENANCE=max docker buildx build --quiet --load --metadata-file "${WORK}/metadata.json" \
    -f "${DOCKERFILE}" -t "${CANDIDATE}" "${WORK}/context" > /dev/null 2>&1 ||
    stop 'build -- the image did not build'
  bash "${ROOT}/scripts/check-build-provenance.sh" "${WORK}/metadata.json" > /dev/null 2>&1 9>&- ||
    stop 'build -- the build resolved an image that is not a verified Docker Hardened Image pin (scripts/check-build-provenance.sh)'
  pass 'build -- built, from verified Docker Hardened Image pins only'
  # The image that was built is read, layer by layer, as deploy.sh reads the
  # instance's (#4159, #5099).
  bash "${ROOT}/scripts/check-image-layers.sh" "${CANDIDATE}" >&2 9>&- ||
    stop 'image layers -- the image carries an env file, a secret, or a setuid, setgid or capability file, or could not be read: not used'
  pass 'image layers -- no env file, secret, setuid, setgid or capability file in any layer'

  for document in "${WORK}"/vex/*.vex.json; do
    [ -f "${document}" ] && vex+=(--vex "${document}")
  done
  [ "${#vex[@]}" -gt 0 ] || stop 'CVE scan -- no VEX document was kept for the base image'
  # What the scan prints goes to stderr: on a refusal it names each CVE, its
  # package and the version that fixes it, all public, and the operator needs
  # them (#5099).
  bash "${ROOT}/scripts/scan-image-cves.sh" "${vex[@]}" "${CANDIDATE}" >&2 9>&- ||
    stop 'CVE scan -- the image holds a critical or high CVE with a fix, or the scan did not run (stderr says which): not used; docs/self-hosting/vps.md section 8.3 says what to do'
  pass 'CVE scan -- no critical or high CVE with a fix'

  docker tag "${CANDIDATE}" "${image}" > /dev/null 2>&1 || stop 'build -- the checked image could not be named'
  # scan-instance-image.yml builds in a clone with no .env; a box has one. Made
  # only where there is nothing, and never through a link (noclobber).
  if [ ! -e "${HERE}/.env" ] && [ ! -L "${HERE}/.env" ]; then
    (set -o noclobber && : > "${HERE}/.env") 2> /dev/null
  fi
  # Keeps .env's owner (#5115): this runs as root, and the clone is not root's.
  vps_set_env "${HERE}/.env" OYL_RESTIC_IMAGE "${image}" || stop 'build -- could not write OYL_RESTIC_IMAGE into .env'
  pass 'build -- .env names the new image'
}

# --- the timers ---------------------------------------------------------------

UNIT_DIR="${R}/etc/systemd/system"
# The guard each timer runs first, as root, from outside the clone.
GUARD="${VPS_RESTIC_GUARD}"

# write_guard: the guard script, with the clone's paths and owner fixed in it
# now. It runs before restic.sh does, and refuses when any of those paths is
# owned by someone other than root or that owner, or is writable by others, or
# by a group that is not the owner's group. It names each path it refuses, by
# where it is in the clone (#5115).
write_guard() {
  local uid gid path paths=''
  read -r uid gid _ <<< "$(vps_owner_mode "${ROOT}")"
  [ -n "${uid}" ] || stop 'timers -- could not read who owns the clone'
  while IFS= read -r -d '' path; do
    paths+=" $(printf '%q' "${path}")"
  done < <(vps_guard_paths "${ROOT}" "${HERE}")
  mkdir -p "${R}${GUARD%/*}" || return 1
  cat > "${R}${GUARD}.new" << EOF || return 1
#!/usr/bin/env bash
# Written by restic.sh install-timers (#3731). Run it again rather than edit this.
# Refuses to let a timer run the clone's restic.sh as root unless every path
# below is owned by root or uid ${uid}, and none is writable by others or by a
# group other than gid ${gid}.
refused=''
clone=$(printf '%q' "${ROOT}")
for path in${paths}; do
  bad=0
  read -r uid gid mode <<< "\$(stat -c '%u %g %a' "\${path}" 2> /dev/null || stat -f '%u %g %Lp' "\${path}" 2> /dev/null)"
  case "\${uid}" in 0 | ${uid}) ;; *) bad=1 ;; esac
  case "\${mode}" in '' | *[!0-7]*) bad=1; mode=0 ;; esac
  [ \$((8#\${mode} & 2)) -eq 0 ] || bad=1
  if [ \$((8#\${mode} & 16)) -ne 0 ]; then
    case "\${gid}" in 0 | ${gid}) ;; *) bad=1 ;; esac
  fi
  [ "\${bad}" -eq 0 ] && continue
  name="\${path#"\${clone}"/}"
  [ "\${path}" != "\${clone}" ] || name="the clone's folder"
  refused="\${refused:+\${refused}, }\${name}"
done
[ -z "\${refused}" ] || { printf 'FAIL timers -- not run as root: not there, not owned by root or the clone'"'"'s installer, or others can write to it: %s\n' "\${refused}"; exit 1; }
EOF
  chmod 755 "${R}${GUARD}.new" && mv "${R}${GUARD}.new" "${R}${GUARD}"
}

# unit <name> <description> <step> <calendar>: a oneshot service that runs
# this script's <step>, and the timer that starts it.
unit() {
  local name="$1" description="$2" step="$3" calendar="$4"
  cat > "${UNIT_DIR}/${name}.service" << EOF
# Written by restic.sh install-timers (#3731). Run it again rather than edit this.
[Unit]
Description=On Your Left: ${description}
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
ExecStartPre=/usr/bin/env bash ${GUARD}
ExecStart=/usr/bin/env bash "${HERE}/restic.sh" ${step}
EOF
  cat > "${UNIT_DIR}/${name}.timer" << EOF
# Written by restic.sh install-timers (#3731). Run it again rather than edit this.
[Unit]
Description=On Your Left: ${description}, on its schedule

[Timer]
OnCalendar=${calendar}
Persistent=true
RandomizedDelaySec=10m

[Install]
WantedBy=timers.target
EOF
}

install_timers() {
  local said
  [ -n "${R}" ] || [ "$(id -u)" = 0 ] || stop 'timers -- run it as root'
  mkdir -p "${UNIT_DIR}" || stop 'timers -- no systemd unit folder'
  write_guard || stop 'timers -- could not write the guard'
  if ! said="$(bash "${R}${GUARD}" 2> /dev/null)"; then
    printf '%s\n' "${said:-FAIL timers -- the guard did not run}"
    exit 1
  fi
  # A quarter past every sixth hour; the local snapshot is taken on the
  # service's own interval, and a snapshot still being written is skipped.
  unit onyourleft-restic-backup 'the off-box backup to B2 (restic backup)' backup '*-*-* 00/6:15:00' ||
    stop 'timers -- could not write the backup timer'
  # Half an hour after each backup, so nothing outlives the retention by more
  # than one backup interval.
  unit onyourleft-restic-forget 'the forget and prune (restic forget --prune)' forget '*-*-* 00/6:45:00' ||
    stop 'timers -- could not write the forget timer'
  unit onyourleft-restic-check 'the weekly check of the off-box backup (restic check)' check 'Sun *-*-* 04:45:00' ||
    stop 'timers -- could not write the check timer'
  systemctl daemon-reload > /dev/null 2>&1 || stop 'timers -- systemctl daemon-reload failed'
  systemctl enable --now onyourleft-restic-backup.timer onyourleft-restic-forget.timer \
    onyourleft-restic-check.timer > /dev/null 2>&1 || stop 'timers -- the timers could not be enabled'
  pass 'timers -- backup and forget every 6 hours, check weekly, behind the clone guard, enabled'
}

# --- main ---------------------------------------------------------------------

[ "$#" -eq 1 ] || usage
case "$1" in
  build) build ;;
  init) run_restic init '' init ;;
  backup) backup ;;
  forget) forget ;;
  check)
    run_restic check ping-check check --quiet "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" \
      "--read-data-subset=${CHECK_SUBSET}"
    ;;
  install-timers) install_timers ;;
  *) usage ;;
esac
