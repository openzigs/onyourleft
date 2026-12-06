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
#   sudo bash restic.sh forget           # weekly: forget by the retention, and prune
#   sudo bash restic.sh check            # weekly: check, reading a part of the data
#   sudo bash restic.sh install-timers   # write and enable the three timers
#
# Run on the box, as root (it runs Docker), from the deploy folder's clone.
# One PASS or FAIL line per step on stdout, and nothing else there: no
# repository, bucket, key, URL or snapshot id. restic's own output goes to
# stderr, which the systemd journal on the box keeps, and is never quoted in a
# pull request (the hosted deploy rules, section 6).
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
#   ping-forget       ... of the weekly forget and prune
#   ping-check        ... of the weekly check
#
# restic reads the first three inside its container; the ping URLs are read
# here, by the host, because the image has no shell and no curl (vps_ping in
# lib.sh keeps each URL out of every process's arguments).
#
# The schedules are host systemd timers (install-timers), because the image
# has no shell for a loop: every 6 hours `backup`, then a ping on success;
# weekly `forget --prune`, then its ping; weekly `check
# --read-data-subset=5%`, then its ping. A missed run is a missed ping, and
# healthchecks.io says so.
#
# THE RETENTION (`forget`): the newest 4 snapshots (a day of them) and the
# newest of each day for 7 days. `forget` runs weekly, so a snapshot is in the
# repository for at most 14 days; B2 then keeps a pruned file hidden for 30
# days before its lifecycle rule deletes it (daysFromHidingToDeleting: 30,
# the window in which files a stolen key hid can be un-hidden). So data
# erased from the instance can persist off the box for up to 45 days
# (docs/self-hosting/vps.md section 7). The prune runs with `--max-unused 0`:
# restic's default (5%) leaves a partly-used pack alone, so chunks of erased
# data could stay in the repository past the 14 days; 0 repacks them all.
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
# The two weekly commands' retention, and the share of the data `check` reads.
RETENTION=(--keep-last 4 --keep-within-daily 7d)
CHECK_SUBSET='5%'
# Two uploads at a time: restic.compose.yaml's /tmp holds two packs.
CONNECTIONS=(-o s3.connections=2)
# A command that finds the repository locked by another waits this long.
LOCK_WAIT=(--retry-lock 30m)
WORK=''

trap 'if [ -n "${WORK}" ]; then rm -rf "${WORK}"; fi' EXIT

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
    [ -s "${SECRETS}/${file}" ] || stop "credentials -- secrets-restic/${file} is missing or empty (docs/self-hosting/vps.md section 7)"
  done
}

# run_restic <step> <ping file or ''> <restic args...>: one restic command;
# its PASS line with the time it took, then its check's ping.
run_restic() {
  local step="$1" ping="$2" started
  shift 2
  credentials_present
  started="$(date +%s)"
  vps_restic "${HERE}" "$@" >&2 || stop "${step} -- restic failed; its own output is on stderr (from a timer, in the journal)"
  pass "${step} -- done in $(seconds_since "${started}") s"
  if [ -n "${ping}" ]; then
    vps_ping "${SECRETS}/${ping}" || stop "${step} -- done, but its check could not be pinged (secrets-restic/${ping})"
    pass "${step} -- its check pinged"
  fi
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

# set_env <name> <value>: the one line for name in `.env`, replaced or added.
set_env() {
  local file="${HERE}/.env" kept
  kept="$(grep -v "^$1=" "${file}" 2> /dev/null)"
  { [ -n "${kept}" ] && printf '%s\n' "${kept}"; printf '%s=%s\n' "$1" "$2"; } > "${file}.new" &&
    mv "${file}.new" "${file}"
}

build() {
  local deployed head version sha base image document vex=()
  # Only at the commit deploy.sh verified: its signed tag is the only way code
  # reaches the box, and that includes the Dockerfile this builds.
  deployed="$( [ -f "${HERE}/.deployed" ] && sed -n 's/^commit=//p' "${HERE}/.deployed" | head -n 1)"
  head="$(git -C "${ROOT}" rev-parse HEAD 2> /dev/null)"
  [ -n "${deployed}" ] && [ "${head}" = "${deployed}" ] ||
    stop 'build -- the checkout is not the commit deploy.sh verified; deploy a signed tag first'
  [ -z "$(git -C "${ROOT}" status --porcelain --untracked-files=no 2> /dev/null)" ] ||
    stop 'build -- the clone has changes to tracked files; it builds the verified commit exactly'
  pass 'build -- the checkout is the commit deploy.sh verified'

  version="$(source_version)"
  sha="$(source_sha256)"
  [ -n "${version}" ] && [ -n "${sha}" ] || stop 'source -- restic/Dockerfile pins no source tarball and SHA-256'
  WORK="$(mktemp -d)" || stop 'build -- could not make a work directory'
  # The build context is this folder and holds the tarball alone.
  mkdir "${WORK}/context"
  curl -fsSL --proto '=https' --tlsv1.2 --max-time 600 -o "${WORK}/context/restic-${version}.tar.gz" \
    "https://github.com/restic/restic/releases/download/v${version}/restic-${version}.tar.gz" 2> /dev/null ||
    stop 'source -- the release tarball could not be fetched'
  [ "$(sha256_of "${WORK}/context/restic-${version}.tar.gz")" = "${sha}" ] ||
    stop 'source -- the tarball is not the one restic/Dockerfile pins'
  pass 'source -- the tarball matches its pinned SHA-256'

  base="$(awk 'tolower($1) == "from" { for (i = 2; i <= NF; i++) if ($i !~ /^--/) { image = $i; break } } END { print image }' \
    "${DOCKERFILE}")"
  [ -n "${base}" ] || stop 'base image -- restic/Dockerfile names none'
  bash "${ROOT}/scripts/verify-dhi-image.sh" --vex-dir "${WORK}/vex" "${base}" > /dev/null 2>&1 ||
    stop 'base image -- the Docker Hardened Image did not verify'
  pass 'base image -- verified, and its VEX document kept'

  image="${IMAGE_REPOSITORY}:${head:0:12}"
  BUILDX_METADATA_PROVENANCE=max docker buildx build --quiet --load --metadata-file "${WORK}/metadata.json" \
    -f "${DOCKERFILE}" -t "${image}" "${WORK}/context" > /dev/null 2>&1 ||
    stop 'build -- the image did not build'
  bash "${ROOT}/scripts/check-build-provenance.sh" "${WORK}/metadata.json" > /dev/null 2>&1 ||
    stop 'build -- the build resolved an image that is not a verified Docker Hardened Image pin (scripts/check-build-provenance.sh)'
  pass 'build -- built, from verified Docker Hardened Image pins only'

  for document in "${WORK}"/vex/*.vex.json; do
    [ -f "${document}" ] && vex+=(--vex "${document}")
  done
  [ "${#vex[@]}" -gt 0 ] || stop 'CVE scan -- no VEX document was kept for the base image'
  bash "${ROOT}/scripts/scan-image-cves.sh" "${vex[@]}" "${image}" > /dev/null 2>&1 ||
    stop 'CVE scan -- the image holds a critical or high CVE with a fix, or the scan did not run: not used'
  pass 'CVE scan -- no critical or high CVE with a fix'

  set_env OYL_RESTIC_IMAGE "${image}" || stop 'build -- could not write OYL_RESTIC_IMAGE into .env'
  pass 'build -- .env names the new image'
}

# --- the timers ---------------------------------------------------------------

UNIT_DIR="${R}/etc/systemd/system"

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
ExecStart=/usr/bin/env bash ${HERE}/restic.sh ${step}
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
  [ -n "${R}" ] || [ "$(id -u)" = 0 ] || stop 'timers -- run it as root'
  mkdir -p "${UNIT_DIR}" || stop 'timers -- no systemd unit folder'
  # A quarter past every sixth hour; the local snapshot is taken on the
  # service's own interval, and a snapshot still being written is skipped.
  unit onyourleft-restic-backup 'the off-box backup to B2 (restic backup)' backup '*-*-* 00/6:15:00' ||
    stop 'timers -- could not write the backup timer'
  unit onyourleft-restic-forget 'the weekly forget and prune (restic forget --prune)' forget 'Sun *-*-* 03:15:00' ||
    stop 'timers -- could not write the forget timer'
  unit onyourleft-restic-check 'the weekly check of the off-box backup (restic check)' check 'Sun *-*-* 04:45:00' ||
    stop 'timers -- could not write the check timer'
  systemctl daemon-reload > /dev/null 2>&1 || stop 'timers -- systemctl daemon-reload failed'
  systemctl enable --now onyourleft-restic-backup.timer onyourleft-restic-forget.timer \
    onyourleft-restic-check.timer > /dev/null 2>&1 || stop 'timers -- the timers could not be enabled'
  pass 'timers -- backup every 6 hours, forget and check weekly, enabled'
}

# --- main ---------------------------------------------------------------------

[ "$#" -eq 1 ] || usage
case "$1" in
  build) build ;;
  init) run_restic init '' init ;;
  backup)
    run_restic backup ping-backup backup --quiet "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" \
      --host "${VPS_RESTIC_HOST}" --exclude '/backups/.partial-*' /backups
    ;;
  forget)
    run_restic forget ping-forget forget --quiet "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" \
      --host "${VPS_RESTIC_HOST}" "${RETENTION[@]}" --prune --max-unused 0
    ;;
  check)
    run_restic check ping-check check --quiet "${LOCK_WAIT[@]}" "${CONNECTIONS[@]}" \
      "--read-data-subset=${CHECK_SUBSET}"
    ;;
  install-timers) install_timers ;;
  *) usage ;;
esac
