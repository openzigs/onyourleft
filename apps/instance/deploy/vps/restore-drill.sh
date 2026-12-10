#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# restore-drill.sh -- the monthly restore drill of the hosted box's off-box
# backup (#3731, epic #3507). It proves a restore gives a WORKING instance,
# not only a readable database: the latest restic snapshot comes back from
# B2, the instance's own restore and verify accept it, the instance starts on
# it, the dedicated drill athlete signs in and reads its synced rides back, and
# a room opens on it and two clients join it (#3862).
#
#   bash apps/instance/deploy/vps/restore-drill.sh
#
# Run by the owner, on a THROWAWAY local Docker host (never the hosted box),
# from a clone at the tag the box runs, with the same two images built from it
# (apps/instance/Dockerfile, and restic/Dockerfile beside this file):
#
#   OYL_DRILL_WORK_DIR   a directory on an ENCRYPTED disk, excluded from every
#                        sync and backup (checked first; see below)
#   OYL_DRILL_KEY_FILE   the drill athlete's key (drill.ts keygen), which the
#                        owner holds off the repository and off the box: an
#                        ABSOLUTE path, in a folder kept as secrets-restic/ is
#                        (checked first; see below)
#   OYL_DRILL_SECOND_KEY_FILE
#                        the second drill athlete's key, held the same way:
#                        the room's second client (#3862)
#   OYL_INSTANCE_IMAGE   the instance image, built from the tag the box runs
#   OYL_RESTIC_IMAGE     the restic image, built from the same tag
#
# and restic's credentials in `secrets-restic/` beside this file, as on the box
# (restic.sh says what each file is), with one more: `ping-drill`, the drill's
# healthchecks.io ping URL. A READ-ONLY B2 key is enough, and is the one to use
# (listBuckets, listFiles, readFiles): restic restores with --no-lock, so it
# writes nothing to the repository. Never the box's write-and-hide key.
#
# In order, one PASS or FAIL line each, stopping at the first FAIL:
#
#   1. Hygiene: the work directory's disk is encrypted (FileVault on that
#      volume on a Mac, dm-crypt under it on Linux), and the directory is
#      outside every sync folder and excluded from backup (Time Machine's
#      exclusion on a Mac, a CACHEDIR.TAG on Linux). The same for
#      `secrets-restic/`, which opens every rider's data. Docker's data root,
#      where the restored volume is written, is on an encrypted disk too (on a
#      Mac, Docker Desktop's disk image is under the home folder, so the home
#      folder's volume). Each drill athlete's key file is named by an absolute
#      path (a relative one, mounted with -v, would be a Docker named volume,
#      made outside the drill's projects where the wipe check never looks),
#      in a folder kept as secrets-restic/ is (#3885). Any of them untrue is a
#      FAIL before anything runs.
#   2. restic restores the latest snapshot restic.sh tagged complete into
#      the work directory; one restic left incomplete is never restored.
#   3. `cli.ts restore` restores its newest local snapshot into a new volume,
#      and `cli.ts verify` reads it back.
#   4. The instance starts on it, and makes its own keys there: the box's
#      secret is never on this host, so the restored keys cannot be opened.
#   5. The drill athlete signs in, on a new session, and reads every synced
#      ride back, record and file (drill.ts read-back).
#   6. The drill athlete opens a sealed group ride on a synthetic route, the
#      second drill athlete joins it by its code, a client of each is seated
#      on a room socket (a ticket the instance issued, the room's welcome),
#      both leave, and the room is over, its route deleted (drill.ts room).
#      That is the PASS path only: a room that fails after it opened is left
#      open (one nobody rode closes a day after it was made), and the wipe
#      removes it with the rest of the restored instance (#3885). The client
#      opens a room only on this drill's origin, which no live instance has.
#      Each client run is bounded: CLIENT_SECONDS, below.
#   7. The timings, and the drill's check is pinged.
#
# AFTERWARDS, whatever happened above, it removes the restored data, the
# containers and the Docker volumes of both drill projects, and CHECKS they
# are gone, with a PASS or FAIL line of its own.
#
# Prints PASS/FAIL lines and timings on stdout and nothing else: no address,
# bucket, key, athlete, count of riders or snapshot name. Progress and the
# tools' own output go to stderr. Evidence in a pull request is these lines.
#
# Plain bash 3.2: a Mac runs it.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=apps/instance/deploy/vps/lib.sh
. "${HERE}/lib.sh"

# The two Compose projects the drill makes, and nothing else uses.
PROJECT=onyourleft-drill
RESTIC_PROJECT=onyourleft-drill-restic
# The restored instance's origin: never the real one, which is not on this host.
DRILL_HOST=drill.example.invalid
READY_SECONDS=180
# The most one drill client run may take, the container's start included
# (#3885). The client bounds each of its own waits (each request, each
# welcome, three minutes for the room to be over), which come to well under
# this; past it the drill stops reading the client, fails, and the wipe's
# `down` stops its container.
CLIENT_SECONDS=600

started_at="$(date +%s)"
DRILL=''
failed=0

pass() { printf 'PASS %s\n' "$1"; }
fail() {
  printf 'FAIL %s\n' "$1"
  failed=1
}
# shellcheck disable=SC2329 # called by wipe, which the EXIT trap runs
say() { printf 'restore-drill: %s\n' "$1" >&2; }
since() { printf '%s' "$(($(date +%s) - $1))"; }

# --- 1. hygiene -------------------------------------------------------------------

disk_encrypted() {
  local source
  case "$(uname -s)" in
    # FileVault of the volume the path is on, not only the boot volume's.
    Darwin)
      source="$(df -P "$1" 2> /dev/null | awk 'NR == 2 { print $1 }')"
      [ -n "${source}" ] && grep -qE '^[[:space:]]*FileVault:[[:space:]]+Yes$' <<< "$(diskutil info "${source}" 2> /dev/null)"
      ;;
    Linux)
      source="$(findmnt -no SOURCE --target "$1" 2> /dev/null)"
      [ -n "${source}" ] && grep -qx crypt <<< "$(lsblk -sno TYPE "${source}" 2> /dev/null)"
      ;;
    *) return 1 ;;
  esac
}

# outside_sync <dir>: not inside a folder a sync client uploads.
outside_sync() {
  local home root
  # As the work directory was resolved: every link followed.
  home="$(cd "${HOME:-/nonexistent}" 2> /dev/null && pwd -P)" || home="${HOME:-/nonexistent}"
  for root in "${home}/Library/Mobile Documents" "${home}/Library/CloudStorage" "${home}/Dropbox" \
    "${home}/Google Drive" "${home}/Nextcloud" "${home}/Sync"; do
    case "$1/" in "${root}/"*) return 1 ;; esac
  done
  case "$1/" in "${home}/OneDrive"*) return 1 ;; esac
  # iCloud's "Desktop & Documents" uploads both, and nothing here can see it is off.
  if [ "$(uname -s)" = Darwin ]; then
    case "$1/" in "${home}/Desktop/"* | "${home}/Documents/"*) return 1 ;; esac
  fi
  return 0
}

# excluded_from_backup <dir>
excluded_from_backup() {
  if [ "$(uname -s)" = Darwin ]; then
    grep -q '\[Excluded\]' <<< "$(tmutil isexcluded "$1" 2> /dev/null)"
  else
    [ -f "$1/CACHEDIR.TAG" ] && grep -qx 'Signature: 8a477f597d28d172789f06886806bc55' <<< "$(head -n 1 "$1/CACHEDIR.TAG")"
  fi
}

hygiene() {
  local work secrets root
  if [ -z "${OYL_DRILL_WORK_DIR:-}" ] || ! work="$(cd "${OYL_DRILL_WORK_DIR}" 2> /dev/null && pwd -P)"; then
    fail 'hygiene -- OYL_DRILL_WORK_DIR is not a directory'
    return 1
  fi
  if disk_encrypted "${work}"; then
    pass 'hygiene -- the work directory is on an encrypted disk'
  else
    fail 'hygiene -- the work directory is not on an encrypted disk (FileVault, or dm-crypt on Linux)'
    return 1
  fi
  if outside_sync "${work}" && excluded_from_backup "${work}"; then
    pass 'hygiene -- the work directory is outside every sync folder and excluded from backup'
  else
    fail 'hygiene -- the work directory is in a sync folder or not excluded from backup (tmutil addexclusion, or a CACHEDIR.TAG)'
    return 1
  fi
  # restic's credentials, here for the drill: kept as the restore is.
  secrets="$(cd "${HERE}/secrets-restic" 2> /dev/null && pwd -P)" || secrets=''
  if [ -n "${secrets}" ] && disk_encrypted "${secrets}" && outside_sync "${secrets}" && excluded_from_backup "${secrets}"; then
    pass 'hygiene -- secrets-restic/ is on an encrypted disk, outside every sync folder and excluded from backup'
  else
    fail 'hygiene -- secrets-restic/ is missing, or not on an encrypted disk, or in a sync folder, or not excluded from backup'
    return 1
  fi
  # Where Docker writes the restored volume.
  if [ "$(uname -s)" = Darwin ]; then
    root="$(cd "${HOME:-/nonexistent}" 2> /dev/null && pwd -P)" || root=''
  else
    root="$(docker info --format '{{.DockerRootDir}}' 2> /dev/null)"
  fi
  if [ -n "${root}" ] && disk_encrypted "${root}"; then
    pass "hygiene -- Docker's data root is on an encrypted disk"
  else
    fail "hygiene -- Docker's data root is not on an encrypted disk, or could not be read"
    return 1
  fi
  key_hygiene OYL_DRILL_KEY_FILE && key_hygiene OYL_DRILL_SECOND_KEY_FILE || return 1
  pass "hygiene -- both drill athletes' keys are in folders on an encrypted disk, outside every sync folder and excluded from backup"
  DRILL="${work}/onyourleft-drill"
}

# key_hygiene <variable>: the key file the variable names is an absolute path,
# in a folder kept as secrets-restic/ is (#3885). Names the variable, never
# its value.
key_hygiene() {
  local file="${!1:-}" folder
  case "${file}" in
    /*) ;;
    *)
      fail "hygiene -- $1 must be an absolute path"
      return 1
      ;;
  esac
  folder="$(cd "$(dirname "${file}")" 2> /dev/null && pwd -P)" || folder=''
  if [ -n "${folder}" ] && disk_encrypted "${folder}" && outside_sync "${folder}" && excluded_from_backup "${folder}"; then
    return 0
  fi
  fail "hygiene -- the folder of $1 is missing, or not on an encrypted disk, or in a sync folder, or not excluded from backup"
  return 1
}

preflight() {
  local file
  [ -n "${OYL_INSTANCE_IMAGE:-}" ] && [ -n "${OYL_RESTIC_IMAGE:-}" ] || {
    fail 'setup -- OYL_INSTANCE_IMAGE and OYL_RESTIC_IMAGE must name the images built from the tag the box runs'
    return 1
  }
  [ -n "${OYL_DRILL_KEY_FILE:-}" ] && [ -r "${OYL_DRILL_KEY_FILE}" ] || {
    fail "setup -- OYL_DRILL_KEY_FILE is not a key file this user can read"
    return 1
  }
  [ -n "${OYL_DRILL_SECOND_KEY_FILE:-}" ] && [ -r "${OYL_DRILL_SECOND_KEY_FILE}" ] || {
    fail "setup -- OYL_DRILL_SECOND_KEY_FILE is not a key file this user can read"
    return 1
  }
  for file in repository restic-password b2-credentials ping-drill; do
    [ -s "${HERE}/secrets-restic/${file}" ] || {
      fail "setup -- secrets-restic/${file} is missing or empty"
      return 1
    }
  done
  if [ -e "${DRILL}" ]; then
    fail 'setup -- an earlier drill left its folder in the work directory; this run removes it, then run the drill again'
    return 1
  fi
  if ! { mkdir -p "${DRILL}/restored/backups" "${DRILL}/stack/secrets" "${DRILL}/stack/caddy" &&
    chmod 700 "${DRILL}" "${DRILL}/stack/secrets" &&
    drill_env > "${DRILL}/drill.env"; }; then
    fail 'setup -- the drill folder could not be made'
    return 1
  fi
  pass 'setup -- images, keys and credentials present'
}

# drill_env: every variable compose.yaml and restic.compose.yaml require
# (`:?`), for the drill: Compose reads the whole file for every command, so
# one missing stops the drill. Placeholders where the drill never uses the
# service: alloy (#3840) is never started here, so it ships nothing.
# restore-drill.test.sh runs the real `docker compose config` over both files
# with this, so a newly required variable fails the suite, not the drill.
drill_env() {
  printf '%s\n' "OYL_INSTANCE_IMAGE=${OYL_INSTANCE_IMAGE}" "OYL_RESTIC_IMAGE=${OYL_RESTIC_IMAGE}" \
    "OYL_VPS_HOSTNAME=${DRILL_HOST}" "OYL_INSTANCE_CONTACT_EMAIL=drill@${DRILL_HOST}" \
    "OYL_BACKUP_DIR=${DRILL}/restored/backups" \
    "OYL_ALLOY_REMOTE_WRITE_URL=https://${DRILL_HOST}/drill-placeholder" \
    "OYL_ALLOY_REMOTE_WRITE_USER=drill-placeholder"
}

# --- the drill's two projects ----------------------------------------------------

# stack <args...>: compose.yaml, as the box runs it, in the drill's own project.
stack() {
  docker compose -p "${PROJECT}" --project-directory "${DRILL}/stack" -f "${HERE}/compose.yaml" \
    --env-file "${DRILL}/drill.env" "$@"
}

# restic_drill <args...>: restic.compose.yaml with the credentials beside this file.
restic_drill() {
  docker compose -p "${RESTIC_PROJECT}" --project-directory "${HERE}" -f "${HERE}/restic.compose.yaml" \
    --env-file "${DRILL}/drill.env" "$@"
}

# drill_client <command> <key mount...> -- <drill.ts flags...>: the drill client
# in the instance image, against the restored instance, each key file mounted
# read-only. Its PASS and FAIL lines go through to stdout; `seen` is how many
# PASS lines it printed and `client` its exit, empty when it did not finish
# within CLIENT_SECONDS (#3885).
seen=0
client=''
drill_client() {
  local command="$1" line left deadline mounts=()
  shift
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    mounts+=(-v "$1")
    shift
  done
  shift
  seen=0
  client=''
  deadline=$(($(date +%s) + CLIENT_SECONDS))
  # Each line waited for only as long as the run has left.
  while left=$((deadline - $(date +%s))) && [ "${left}" -gt 0 ] && IFS= read -r -t "${left}" line; do
    case "${line}" in
      'PASS '*) printf '%s\n' "${line}"; seen=$((seen + 1)) ;;
      'FAIL '*) printf '%s\n' "${line}"; failed=1 ;;
      'EXIT '*) client="${line#EXIT }" ;;
    esac
  done < <(stack run --rm --no-deps -T ${mounts[@]+"${mounts[@]}"} --entrypoint node backup \
    src/operator/drill.ts "${command}" --url http://instance:8787 --origin "https://${DRILL_HOST}" "$@" \
    2> /dev/null; printf 'EXIT %s\n' "$?")
  [ -n "${client}" ] || fail "${command} -- the drill client did not finish within ${CLIENT_SECONDS} s"
}

# --- 2 to 7. the drill ------------------------------------------------------------

drill() {
  local at snapshot verified
  at="$(date +%s)"
  # --no-lock: a restore that writes nothing, so a read-only key works.
  restic_drill run --rm -T -v "${DRILL}/restored:/restore" restic \
    restore latest --no-lock --host "${VPS_RESTIC_HOST}" --tag "${VPS_RESTIC_COMPLETE_TAG}" --target /restore >&2 ||
    { fail 'restic restore -- the latest snapshot did not restore'; return 1; }
  pass "restic restore -- the latest snapshot, in $(since "${at}") s"

  # The newest local snapshot it held; snapshot names sort by time.
  snapshot="$(cd "${DRILL}/restored/backups" 2> /dev/null && find . -maxdepth 1 -type d -name 'snapshot-*' | sed 's#^\./##' | LC_ALL=C sort | tail -n 1)"
  [ -n "${snapshot}" ] || { fail 'restic restore -- it held no local snapshot'; return 1; }

  at="$(date +%s)"
  stack run --rm --no-deps -T --entrypoint node backup src/operator/cli.ts restore "/backups/${snapshot}" >&2 ||
    { fail 'cli restore -- the instance refused the snapshot'; return 1; }
  verified="$(stack run --rm --no-deps -T --entrypoint node backup src/operator/cli.ts verify 2> /dev/null | tail -n 1)"
  case "${verified}" in
    *'"integrity":true'*) pass "cli restore and verify -- restored and read back, in $(since "${at}") s" ;;
    *) fail 'cli verify -- the restored database did not check out'; return 1 ;;
  esac

  at="$(date +%s)"
  stack up -d --wait --wait-timeout "${READY_SECONDS}" instance >&2 ||
    { fail 'start -- the instance did not come up on the restored data'; return 1; }
  # Its own keys: the box's secret is not here, so the restored ones are sealed shut.
  stack exec -T instance node src/operator/cli.ts instance-key reset >&2 ||
    { fail 'start -- the instance could not make its keys'; return 1; }
  pass "start -- the instance is up on the restored data, in $(since "${at}") s"

  at="$(date +%s)"
  drill_client read-back "${OYL_DRILL_KEY_FILE}:/run/drill/key:ro" -- --key /run/drill/key
  # The client prints two PASS lines when it read every ride back, and exits 0.
  if [ "${client}" != 0 ] || [ "${failed}" -ne 0 ] || [ "${seen}" -lt 2 ]; then
    fail "read-back -- the drill athlete's rides were not read back"
    return 1
  fi
  pass "read-back -- in $(since "${at}") s"

  # A room, and two clients in it: it waits a minute or so for the room to be
  # over once both have left, which is when the instance deletes its route.
  at="$(date +%s)"
  drill_client room "${OYL_DRILL_KEY_FILE}:/run/drill/key:ro" \
    "${OYL_DRILL_SECOND_KEY_FILE}:/run/drill/second-key:ro" -- \
    --key /run/drill/key --second-key /run/drill/second-key
  # The client prints four PASS lines when both were seated and the room is
  # over, and exits 0.
  if [ "${client}" != 0 ] || [ "${failed}" -ne 0 ] || [ "${seen}" -lt 4 ]; then
    fail 'room -- two clients did not join a room on the restored instance, or it is not over'
    return 1
  fi
  pass "room -- two clients joined a room on the restored instance, and it is over, in $(since "${at}") s"

  if vps_ping "${HERE}/secrets-restic/ping-drill"; then
    pass 'ping -- the drill check pinged'
  else
    fail 'ping -- the drill check could not be pinged (secrets-restic/ping-drill)'
    return 1
  fi
}

# --- afterwards: wipe, and check it is wiped ----------------------------------------

# shellcheck disable=SC2329 # run by the EXIT trap
wipe() {
  local left=0 project
  [ -n "${DRILL}" ] || return 0
  say 'removing the restored data and the drill volumes'
  if [ -f "${DRILL}/drill.env" ]; then
    stack down -v --remove-orphans > /dev/null 2>&1
    restic_drill down -v --remove-orphans > /dev/null 2>&1
  fi
  rm -rf "${DRILL}" 2> /dev/null
  for project in "${PROJECT}" "${RESTIC_PROJECT}"; do
    [ -z "$(docker volume ls -q --filter "label=com.docker.compose.project=${project}" 2> /dev/null)" ] || left=$((left + 1))
    [ -z "$(docker ps -aq --filter "label=com.docker.compose.project=${project}" 2> /dev/null)" ] || left=$((left + 1))
  done
  [ ! -e "${DRILL}" ] || left=$((left + 1))
  if [ "${left}" -eq 0 ]; then
    pass 'wipe -- the restored data, the containers and the volumes are gone'
  else
    fail "wipe -- ${left} thing(s) left behind: remove them by hand (docs/self-hosting/vps.md section 8.5)"
  fi
}

main() {
  hygiene || return
  # From here the work directory may hold riders' data: wipe it whatever happens.
  trap 'wipe; trap - EXIT; exit "${failed}"' EXIT
  preflight || return
  drill || return
  pass "drill -- PASS, in $(since "${started_at}") s"
}

[ "$#" -eq 0 ] || {
  printf 'usage: restore-drill.sh   (settings in the environment; see the top of the file)\n' >&2
  exit 2
}
main
exit "${failed}"
