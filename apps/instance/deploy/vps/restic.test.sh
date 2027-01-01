#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for restic.sh beside this file (#3731).
#
# Each case runs the real restic.sh, copied with lib.sh and restic/Dockerfile
# into a FIXTURE repository (real git), with fake `docker`, `curl` and
# `systemctl` first on PATH that log every call and answer from the case's
# settings, and fake scripts/verify-dhi-image.sh, check-build-provenance.sh,
# check-image-layers.sh and scan-image-cves.sh in the fixture. The fixture's Dockerfile pins the
# SHA-256 of a small synthetic tarball in place of restic's, so the source
# check is the real one over bytes this suite controls.
#
# When OYL_TEST_RESTIC names a restic binary (restic 0.20.0, the version
# restic/Dockerfile pins), the last block runs the REAL restic through the
# same fake `docker`, over a local repository, with /backups mapped to the
# fixture's snapshot folder: what restic itself keeps out of a snapshot. CI's
# `vps` shard has no restic binary, so there it prints SKIP and the argument
# checks above it stand alone; scan-instance-image.yml runs it with the restic it
# has just built (#5099).
#
# Every case asserts that stdout is PASS/FAIL lines only and holds no
# credential and no ping URL; the ping cases also assert that the URL reached
# curl on its standard input and never in its arguments. Synthetic values
# only: example.org names and made-up keys.
#
# Run: bash apps/instance/deploy/vps/restic.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GUIDE="${HERE}/../../../../docs/self-hosting/vps.md"
# The real restic is for the last block only; every other case is the stub's.
REAL_RESTIC="${OYL_TEST_RESTIC:-}"
unset OYL_TEST_RESTIC

pass=0
fail=0
tmp=""
out=""
code=0

cleanup() { [ -n "${tmp}" ] && rm -rf "${tmp}"; }
trap cleanup EXIT

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}

# Values that must never be printed.
PING_URL='https://hc-ping.example.org/0d7c1f5e-backup-fixture'
SECRET_VALUES=("${PING_URL}" hc-ping.example.org fixture-restic-password K004fixturekeyid
  fixture-application-key-value s3.example.org fixture-bucket)

new_case() {
  cleanup
  tmp="$(mktemp -d)"
  F="${tmp}/fix"
  REPO="${tmp}/repo"
  V="${REPO}/apps/instance/deploy/vps"
  mkdir -p "${F}" "${V}/restic" "${REPO}/scripts" "${tmp}/bin" "${tmp}/root"
  cp "${HERE}/restic.sh" "${HERE}/lib.sh" "${HERE}/restic.compose.yaml" "${V}/"
  # The synthetic source tarball, and the Dockerfile pinning ITS SHA-256.
  printf 'not restic, a fixture\n' > "${F}/tarball"
  local sha
  sha="$(shasum -a 256 "${F}/tarball" 2> /dev/null | cut -d ' ' -f 1)"
  [ -n "${sha}" ] || sha="$(sha256sum "${F}/tarball" | cut -d ' ' -f 1)"
  sed -E "s/^(RUN printf '%s  %s\\\\n' )[0-9a-f]{64} /\1${sha} /" "${HERE}/restic/Dockerfile" > "${V}/restic/Dockerfile"
  for script in verify-dhi-image check-build-provenance check-image-layers scan-image-cves; do
    printf '#!/usr/bin/env bash\n{ : <&9; } 2> /dev/null && printf "fd9-open\\n" >> "%s/fd9"\nprintf "%%s %%s\\n" %s "$*" >> "%s/calls"\ncat "%s/say-%s" >&2 2> /dev/null\n[ ! -e "%s/fail-%s" ]\n' \
      "${F}" "${script}" "${F}" "${F}" "${script}" "${F}" "${script}" > "${REPO}/scripts/${script}.sh"
  done
  # verify-dhi-image.sh keeps a VEX document where --vex-dir says, and fails
  # for the compiler (golang) or the final base (static) on its own flag.
  cat > "${REPO}/scripts/verify-dhi-image.sh" << STANDIN
#!/usr/bin/env bash
{ : <&9; } 2> /dev/null && printf 'fd9-open\\n' >> "${F}/fd9"
printf 'verify-dhi-image %s\\n' "\$*" >> "${F}/calls"
case "\$*" in *dhi/golang:*) which=golang ;; *) which=static ;; esac
[ ! -e "${F}/fail-verify-\${which}" ] || exit 1
[ "\$1" != --vex-dir ] || { mkdir -p "\$2" && : > "\$2/base.vex.json"; }
STANDIN
  (
    cd "${REPO}" &&
      git init -q &&
      git -c user.name=fixture -c user.email=fixture@example.org add -A &&
      git -c user.name=fixture -c user.email=fixture@example.org commit -qm fixture
  )
  COMMIT="$(git -C "${REPO}" rev-parse HEAD)"
  printf 'tag=v1\ncommit=%s\nimage=onyourleft-instance:v1\n' "${COMMIT}" > "${V}/.deployed"
  : > "${V}/.deployed.lock"
  printf 'OYL_INSTANCE_IMAGE=onyourleft-instance:v1\nOYL_BACKUP_DIR=/srv/backups\n' > "${V}/.env"
  # The backup service's folder, under the test root: two complete local
  # snapshots, one being written, and deploy.sh's pre-deploy copies (one,
  # younger than the 21 days restic.sh keeps one for).
  B="${tmp}/root/srv/backups"
  OLD=snapshot-2026-12-01T00-00-00-000Z
  NEW=snapshot-2026-12-01T06-00-00-000Z
  mkdir -p "${B}/${OLD}" "${B}/${NEW}" "${B}/.partial-snapshot-2026-12-01T12-00-00-000Z" \
    "${B}/pre-deploy/snapshot-2026-11-25T00-00-00-000Z"
  printf 'old\n' > "${B}/${OLD}/instance.sqlite"
  printf 'new\n' > "${B}/${NEW}/instance.sqlite"
  printf 'partial\n' > "${B}/.partial-snapshot-2026-12-01T12-00-00-000Z/instance.sqlite"
  printf 'erased rider\n' > "${B}/pre-deploy/snapshot-2026-11-25T00-00-00-000Z/instance.sqlite"
  # "Now" is 2026-12-01T08:00:00Z: the newest local snapshot is 2 hours old.
  printf '1796112000\n' > "${F}/now"
  mkdir -p "${V}/secrets-restic"
  printf 's3:https://s3.example.org/fixture-bucket\n' > "${V}/secrets-restic/repository"
  printf 'fixture-restic-password\n' > "${V}/secrets-restic/restic-password"
  printf '[default]\naws_access_key_id = K004fixturekeyid\naws_secret_access_key = fixture-application-key-value\n' \
    > "${V}/secrets-restic/b2-credentials"
  for check in backup forget check; do
    printf '%s\n' "${PING_URL%-backup-fixture}-${check}-fixture" > "${V}/secrets-restic/ping-${check}"
  done
  printf '%s\n' "${PING_URL}" > "${V}/secrets-restic/ping-backup"
  write_fakes
}

write_fakes() {
  cat > "${tmp}/bin/fake" << 'FAKE'
#!/usr/bin/env bash
F="${OYL_FAKE_FIX}"
# The build's lock is fd 9 in restic.sh: nothing it starts may be given it.
{ : <&9; } 2> /dev/null && printf 'fd9-open %s\n' "$(basename "$0")" >> "${F}/fd9"
# Nor a copy of it under another number, as bash 3.2 can make (#5159).
file_id() { PATH="${OYL_FAKE_PATH}" stat -c '%d:%i' - 2> /dev/null || PATH="${OYL_FAKE_PATH}" stat -f '%d:%i'; }
lock="${F%/*}/repo/apps/instance/deploy/vps/.deployed.lock"
for fd in 10 11 12 13 14 15 16 17 18 19; do
  [ -e "/dev/fd/${fd}" ] && [ -f "${lock}" ] || continue
  [ "$(file_id <&"${fd}")" != "$(file_id < "${lock}")" ] || printf 'copy-open %s\n' "$(basename "$0")" >> "${F}/fd9"
done
case "$(basename "$0")" in
  docker)
    printf 'docker %s\n' "$*" >> "${F}/calls"
    case "$*" in
      tag\ *) [ ! -e "${F}/fail-tag-image" ] || exit 1 ;;
      ps\ -aq\ *) cat "${F}/leftovers" 2> /dev/null ;;
      buildx\ build*)
        [ -e "${F}/fail-build" ] && exit 1
        # The case's first build is still running until the case says
        # otherwise. Only the first: a second that got this far goes on, so a
        # lock that did not hold is a red case and not a suite that hangs.
        if [ -e "${F}/hold-build" ] && [ ! -e "${F}/building" ]; then
          printf '%s %s\n' "$$" "${PPID}" > "${F}/building"
          while [ -e "${F}/hold-build" ]; do sleep 0.1; done
        fi
        args=("$@")
        n="${#args[@]}"
        ls -A "${args[n - 1]}" > "${F}/context"
        for ((i = 0; i < n; i++)); do
          [ "${args[i]}" = --metadata-file ] && printf '{}\n' > "${args[i + 1]}"
        done
        ;;
      compose\ *)
        [ -e "${F}/fail-restic" ] && exit 1
        if [ -n "${OYL_TEST_RESTIC:-}" ]; then
          # The real restic, given the arguments after `restic`, with
          # /backups read as the fixture's folder (anchoring kept).
          args=()
          seen=0
          for arg in "$@"; do
            if [ "${seen}" = 1 ]; then args+=("${arg//\/backups/${OYL_FAKE_BACKUPS}}"); fi
            [ "${seen}" = 0 ] && [ "${arg}" = restic ] && seen=1
          done
          RESTIC_REPOSITORY="${F}/repo" RESTIC_PASSWORD=fixture-restic-password RESTIC_CACHE_DIR="${F}/cache" \
            "${OYL_TEST_RESTIC}" "${args[@]}"
          exit $?
        fi
        case " $* " in
          *' restic snapshots '*"--tag  "*) cat "${F}/untagged" 2> /dev/null || printf '[]\n' ;;
          *' restic backup '*)
            printf '{"message_type":"summary","files_new":1,"snapshot_id":"%s"}\n' \
              5e1f0c0ffee0d00d5e1f0c0ffee0d00d5e1f0c0ffee0d00d5e1f0c0ffee0d00d
            [ -e "${F}/exit-3" ] && exit 3
            ;;
          *' restic tag '*) [ -e "${F}/fail-tag" ] && exit 1 ;;
        esac
        ;;
    esac
    exit 0
    ;;
  date)
    if [ "$*" = +%s ] && [ -f "${F}/now" ]; then cat "${F}/now"; else PATH="${OYL_FAKE_PATH}" exec date "$@"; fi
    ;;
  stat)
    # A path listed in stat-as answers as given there: another owner, or a
    # mode, that the suite cannot make with chown.
    line="$(grep -F "${*: -1}|" "${F}/stat-as" 2> /dev/null | head -n 1)"
    if [ -n "${line}" ]; then printf '%s\n' "${line#*|}"; exit 0; fi
    # The open .env, which vps_set_env asks about by its descriptor: with
    # env-as, its real identity and another "uid gid mode"; with
    # env-swaps, once, .env is a link by the time its name is looked at.
    case "$*" in
      *'%d:%i %u'*)
        real="$(PATH="${OYL_FAKE_PATH}" stat "$@")" || exit 1
        [ ! -e "${F}/env-as" ] || real="${real%% *} $(cat "${F}/env-as")"
        printf '%s\n' "${real}"
        if [ -e "${F}/env-swaps" ]; then
          PATH="${OYL_FAKE_PATH}"
          mv .env "${F}/env-moved"
          ln -s "${F}/env-moved" .env
          rm "${F}/env-swaps"
        fi
        exit 0
        ;;
    esac
    PATH="${OYL_FAKE_PATH}" exec stat "$@"
    ;;
  curl)
    printf 'curl %s\n' "$*" >> "${F}/calls"
    args=("$@")
    n="${#args[@]}"
    for ((i = 0; i < n; i++)); do
      if [ "${args[i]}" = -o ] && [ "${args[i + 1]}" != /dev/null ]; then
        [ -e "${F}/fail-fetch" ] && exit 22
        if [ -e "${F}/other-tarball" ]; then printf 'something else\n' > "${args[i + 1]}"; else cp "${F}/tarball" "${args[i + 1]}"; fi
        exit 0
      fi
    done
    # A ping: its configuration on stdin.
    cat >> "${F}/pinged"
    [ ! -e "${F}/fail-ping" ]
    ;;
  systemctl)
    printf 'systemctl %s\n' "$*" >> "${F}/calls"
    ;;
  chown)
    # `chown-as-root`: succeeds, as root's does, and changes nothing.
    printf 'chown %s\n' "$*" >> "${F}/calls"
    # Run in the private folder the new .env is made in, with .env beside it:
    # it becomes a link to a folder just before the move.
    if [ -e "${F}/chown-swaps" ]; then
      PATH="${OYL_FAKE_PATH}"
      mv ../.env "${F}/env-moved"
      ln -s "${F}/a-folder" ../.env
    fi
    [ ! -e "${F}/chown-as-root" ] || exit 0
    PATH="${OYL_FAKE_PATH}" exec chown "$@"
    ;;
  # Linked by a case only: the folder the new .env is made in is swapped for
  # a link to another as soon as it is there.
  mktemp)
    PATH="${OYL_FAKE_PATH}"
    made="$(mktemp "$@")" || exit 1
    case "${made}" in
      */.env.*)
        mv "${made}" "${F}/made-moved"
        ln -s "${F}/a-folder" "${made}"
        ;;
    esac
    printf '%s\n' "${made}"
    ;;
  # The real git, past the look at fd 9 above.
  git) PATH="${OYL_FAKE_PATH}" exec git "$@" ;;
  # Linked by a case only (#3998): the real find, then pre-deploy/ swapped
  # for a symlink to a whole copy of itself, between the prune's listing and
  # its rm. The listing is printed after the swap, so every name the prune
  # reads is already there through the symlink.
  find)
    PATH="${OYL_FAKE_PATH}" find "$@" > "${F}/find-out"
    status=$?
    if [ -e "${F}/find-swaps" ]; then
      PATH="${OYL_FAKE_PATH}"
      rm -f "${F}/find-swaps"
      mv "${OYL_FAKE_BACKUPS}/pre-deploy" "${OYL_FAKE_BACKUPS}/pre-deploy.moved"
      cp -R "${OYL_FAKE_BACKUPS}/pre-deploy.moved" "${F}/pre-deploy.copy"
      ln -s "${F}/pre-deploy.copy" "${OYL_FAKE_BACKUPS}/pre-deploy"
    fi
    cat "${F}/find-out"
    exit "${status}"
    ;;
  # Linked by a case only (#3998): the prune's rm removes nothing, and
  # pre-deploy/ becomes a symlink to an empty folder, so a read-back that
  # looks through the path finds every name gone.
  rm)
    if [ "${1:-}" = -rf ] && [ "${2:-}" = -- ] && [ -e "${F}/rm-swaps" ]; then
      PATH="${OYL_FAKE_PATH}"
      mv "${OYL_FAKE_BACKUPS}/pre-deploy" "${OYL_FAKE_BACKUPS}/pre-deploy.moved"
      mkdir -p "${F}/empty"
      ln -s "${F}/empty" "${OYL_FAKE_BACKUPS}/pre-deploy"
      exit 0
    fi
    PATH="${OYL_FAKE_PATH}" exec rm "$@"
    ;;
esac
FAKE
  chmod +x "${tmp}/bin/fake"
  local name
  for name in docker curl git systemctl stat date chown; do ln -s fake "${tmp}/bin/${name}"; done
  if ! command -v flock > /dev/null 2>&1; then
    # macOS has no flock(1): the same flock(2) call on the same open file, for
    # the one form restic.sh uses, `flock -n <fd>`.
    cat > "${tmp}/bin/flock" << 'FAKE'
#!/usr/bin/env bash
[ "${1:-}" = -n ] || exit 64
exec perl -e 'use Fcntl qw(:flock); open(my $fh, "<&=", $ARGV[0]) or exit 2; flock($fh, LOCK_EX | LOCK_NB) or exit 1; exit 0' "$2"
FAKE
    chmod +x "${tmp}/bin/flock"
  fi
}

run() {
  local real_path="${PATH}"
  out="$(OYL_FAKE_PATH="${real_path}" PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_FAKE_BACKUPS="${B}" \
    OYL_VPS_TEST_ROOT="${tmp}/root" bash "${V}/restic.sh" "$@" 2> "${F}/stderr")"
  code=$?
}

# guard: the timers' guard as a timer runs it, with the fake stat.
guard() {
  local real_path="${PATH}"
  out="$(OYL_FAKE_PATH="${real_path}" PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" \
    bash "${tmp}/root/usr/local/sbin/onyourleft-restic-guard" 2> /dev/null)"
  code=$?
}

# clean <case>: stdout is PASS/FAIL lines only, and no secret is in it.
clean() {
  local line value
  while IFS= read -r line; do
    case "${line}" in 'PASS '* | 'FAIL '* | '') ;; *)
      bad "$1: a line that is neither PASS nor FAIL"
      return 1
      ;;
    esac
  done <<< "${out}"
  for value in "${SECRET_VALUES[@]}" "${COMMIT}"; do
    if grep -qF -- "${value}" <<< "${out}"; then
      bad "$1: printed a value it must not"
      return 1
    fi
  done
  return 0
}

# expect_ok <case> <code> <last line pattern>
expect() {
  local name="$1" want="$2" pattern="$3"
  clean "${name}" || return
  if [ "${code}" -eq "${want}" ] && grep -qE -- "${pattern}" <<< "$(tail -n 1 <<< "${out}")"; then
    ok "${name}"
  else
    bad "${name} (exit ${code})"
  fi
}

calls() { cat "${F}/calls" 2> /dev/null; }

# working_names: the name each build so far gave its image while making it, one
# a line. One that is not of the expected form is left out (#5159).
working_names() {
  sed -nE "s/^docker buildx build .* -t (onyourleft-restic:${COMMIT:0:12}-candidate-[A-Za-z0-9]{6,}) .*/\\1/p" "${F}/calls"
}

# --- backup, forget, check ------------------------------------------------------

new_case
run backup
expect "backup: restic backs the newest snapshot up, tags it complete, then pings its check" 0 '^PASS backup -- its check pinged$'
if grep -qE "^docker compose --project-directory ${V} -f ${V}/restic.compose.yaml run --rm -T restic backup --quiet --json .*--host onyourleft --exclude /backups/\* --exclude !/backups/${NEW} --exclude /backups/pre-deploy /backups$" <<< "$(calls)"; then
  ok "backup: /backups as host onyourleft, everything excluded but the newest snapshot, pre-deploy/ named too"
else
  bad "backup: /backups as host onyourleft, everything excluded but the newest snapshot, pre-deploy/ named too"
fi
if grep -qE "run --rm -T restic tag --quiet .* --add oyl-complete 5e1f0c0ffee0d00d5e1f0c0ffee0d00d5e1f0c0ffee0d00d5e1f0c0ffee0d00d$" <<< "$(calls)" &&
  [ "$(grep -n ' restic tag ' <<< "$(calls)" | cut -d : -f 1)" -gt "$(grep -n ' restic backup ' <<< "$(calls)" | cut -d : -f 1)" ]; then
  ok "backup: the snapshot restic named is tagged complete, after the backup"
else
  bad "backup: the snapshot restic named is tagged complete, after the backup"
fi

# A container a killed run left behind goes, with its /tmp volume, before
# the next run; one still running is never asked for.
new_case
printf 'dead0001\ndead0002\n' > "${F}/leftovers"
run backup
if grep -qxF 'docker ps -aq --filter label=com.docker.compose.project=onyourleft-restic --filter status=exited --filter status=created --filter status=dead' <<< "$(calls)" &&
  grep -qxF 'docker rm -v dead0001 dead0002' <<< "$(calls)" &&
  [ "$(grep -n '^docker rm -v' <<< "$(calls)" | cut -d : -f 1)" -lt "$(grep -n ' restic backup ' <<< "$(calls)" | cut -d : -f 1)" ]; then
  ok "backup: a left-behind restic container and its /tmp volume are removed first"
else
  bad "backup: a left-behind restic container and its /tmp volume are removed first"
fi
new_case
run forget
if ! grep -q '^docker rm' <<< "$(calls)"; then ok "forget: nothing removed when nothing was left behind"; else bad "forget: nothing removed when nothing was left behind"; fi

new_case
: > "${F}/exit-3"
run backup
expect "backup: restic's exit 3 (a file unread) is a FAIL" 1 '^FAIL backup -- restic failed \(exit 3\)'
if ! grep -q ' restic tag ' <<< "$(calls)" && [ ! -e "${F}/pinged" ]; then
  ok "backup: an incomplete snapshot is never tagged complete, and nothing is pinged"
else
  bad "backup: an incomplete snapshot is never tagged complete, and nothing is pinged"
fi

new_case
: > "${F}/fail-tag"
run backup
expect "backup: a snapshot that could not be tagged is a FAIL" 1 '^FAIL backup -- the snapshot could not be tagged complete'
if [ ! -e "${F}/pinged" ]; then ok "backup: no ping when the tag failed"; else bad "backup: no ping when the tag failed"; fi

new_case
rm -rf "${B:?}/${OLD}" "${B:?}/${NEW}"
run backup
expect "backup: a folder with no complete local snapshot is a FAIL, before restic" 1 '^FAIL backup -- the snapshot folder holds no complete local snapshot yet$'
if ! grep -q '^docker' <<< "$(calls)"; then ok "backup: no restic run with nothing to copy"; else bad "backup: no restic run with nothing to copy"; fi

new_case
printf 'OYL_INSTANCE_IMAGE=onyourleft-instance:v1\n' > "${V}/.env"
run backup
expect "backup: no OYL_BACKUP_DIR in .env is a FAIL, before restic" 1 '^FAIL backup -- \.env names no snapshot folder'

new_case
mkdir "${B}/snapshot-x*" "${B}/${NEW}-later"
run backup
if grep -qE " --exclude !/backups/${NEW} --exclude /backups/pre-deploy /backups$" <<< "$(calls)" && ! grep -qF 'snapshot-x*' <<< "$(calls)" && ! grep -qF -- "-later" <<< "$(calls)"; then
  ok "backup: a folder not named as the backup service names them is never put in a pattern"
else
  bad "backup: a folder not named as the backup service names them is never put in a pattern"
fi
if grep -qxF "url = \"${PING_URL}\"" "${F}/pinged" 2> /dev/null && ! grep -qF -- "${PING_URL}" <<< "$(calls)"; then
  ok "backup: the ping URL reached curl on stdin, never in its arguments"
else
  bad "backup: the ping URL reached curl on stdin, never in its arguments"
fi

new_case
: > "${F}/fail-restic"
run backup
expect "backup: a failed restic run is a FAIL and pings nothing" 1 '^FAIL backup -- restic failed'
if [ ! -e "${F}/pinged" ]; then ok "backup: no ping after a failed run"; else bad "backup: no ping after a failed run"; fi

new_case
rm "${V}/secrets-restic/b2-credentials"
run backup
expect "backup: a missing credential file stops before any container" 1 '^FAIL credentials -- secrets-restic/b2-credentials'
if ! grep -q '^docker' <<< "$(calls)"; then ok "backup: no docker call without the credentials"; else bad "backup: no docker call without the credentials"; fi

# --- the pre-deploy prune (#3980) ------------------------------------------------
# "Now" is 2026-12-01T08:00:00Z, so 21 days ago is 2026-11-10T08:00:00Z.
P_EDGE=snapshot-2026-11-10T08-00-00-000Z    # exactly 21 days: removed
P_YOUNG=snapshot-2026-11-10T08-00-01-000Z   # a second under: kept
P_MONTHS=snapshot-2026-09-01T00-00-00-000Z  # months old, as with rare deploys: removed
P_PARTIAL=.partial-snapshot-2026-10-01T00-00-00-000Z
P_RECENT=snapshot-2026-11-25T00-00-00-000Z  # the fixture's own: kept

# pre_deploy_case: the fixture with old, edge, young and partial pre-deploy
# snapshots, every one of them dated.
pre_deploy_case() {
  new_case
  local name
  for name in "${P_EDGE}" "${P_YOUNG}" "${P_MONTHS}" "${P_PARTIAL}"; do
    mkdir -p "${B}/pre-deploy/${name}"
    printf 'erased rider\n' > "${B}/pre-deploy/${name}/instance.sqlite"
  done
}

pre_deploy_case
run backup
expect "backup: the pre-deploy prune runs, and the backup is pinged" 0 '^PASS backup -- its check pinged$'
if [ ! -e "${B}/pre-deploy/${P_EDGE}" ] && [ ! -e "${B}/pre-deploy/${P_MONTHS}" ] &&
  [ ! -e "${B}/pre-deploy/${P_PARTIAL}" ] &&
  grep -qxF 'PASS pre-deploy -- 3 snapshot(s) taken 21 days ago or more removed' <<< "${out}"; then
  ok "backup: a pre-deploy snapshot taken 21 days ago or more is removed, a partial one too"
else
  bad "backup: a pre-deploy snapshot taken 21 days ago or more is removed, a partial one too"
fi
if [ -f "${B}/pre-deploy/${P_YOUNG}/instance.sqlite" ] && [ -f "${B}/pre-deploy/${P_RECENT}/instance.sqlite" ]; then
  ok "backup: a pre-deploy snapshot younger than 21 days is kept, a second under the bound too"
else
  bad "backup: a pre-deploy snapshot younger than 21 days is kept, a second under the bound too"
fi
if [ "$(grep -n '^PASS pre-deploy' <<< "${out}" | cut -d : -f 1)" = 1 ]; then
  ok "backup: the prune is the first thing it reports"
else
  bad "backup: the prune is the first thing it reports"
fi

# #3870: the bound is by age, not by count. deploy.sh keeps the last three,
# so on a box that deploys rarely the only snapshot in pre-deploy/ may be
# months old: it goes all the same, though it is the newest and the only one.
new_case
rm -rf "${B}/pre-deploy/${P_RECENT}"
mkdir -p "${B}/pre-deploy/${P_MONTHS}"
printf 'erased rider\n' > "${B}/pre-deploy/${P_MONTHS}/instance.sqlite"
run backup
expect "backup: with one pre-deploy snapshot, months old, the backup is still pinged" 0 '^PASS backup -- its check pinged$'
if [ ! -e "${B}/pre-deploy/${P_MONTHS}" ] &&
  grep -qxF 'PASS pre-deploy -- 1 snapshot(s) taken 21 days ago or more removed' <<< "${out}"; then
  ok "backup: a pre-deploy snapshot past 21 days is removed when it is the only one, fewer than the three deploy.sh keeps"
else
  bad "backup: a pre-deploy snapshot past 21 days is removed when it is the only one, fewer than the three deploy.sh keeps"
fi

# #3986: what cannot be dated is left, but it is a FAIL and holds the ping:
# the 30-day bound no longer holds for it. A name the backup command does not
# write, a hand copy, a time ahead of the clock, a day the month does not
# have, a plain file, and a symlink named as a snapshot that points outside.
P_UNDATED=(snapshot-old "${P_MONTHS}.bak" snapshot-2099-01-01T00-00-00-000Z snapshot-2026-02-30T00-00-00-000Z)
undated_case() {
  pre_deploy_case
  local name
  for name in "${P_UNDATED[@]}"; do
    mkdir -p "${B}/pre-deploy/${name}"
    printf 'erased rider\n' > "${B}/pre-deploy/${name}/instance.sqlite"
  done
  printf 'erased rider\n' > "${B}/pre-deploy/snapshot-2026-01-03T00-00-00-000Z"
  mkdir -p "${tmp}/elsewhere/snapshot-2026-01-01T00-00-00-000Z"
  printf 'not the backup folder\n' > "${tmp}/elsewhere/snapshot-2026-01-01T00-00-00-000Z/f"
  ln -s "${tmp}/elsewhere/snapshot-2026-01-01T00-00-00-000Z" "${B}/pre-deploy/snapshot-2026-01-02T00-00-00-000Z"
}
undated_case
run backup
expect "backup: an entry the prune cannot date is a FAIL at the end, and the check is not pinged" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if grep -qxF 'FAIL pre-deploy -- 6 item(s) in pre-deploy/ could not be dated as a snapshot and were left: docs/self-hosting/vps.md section 8' <<< "${out}" &&
  grep -qxF 'PASS pre-deploy -- 3 snapshot(s) taken 21 days ago or more removed' <<< "${out}" &&
  grep -q ' restic backup ' <<< "$(calls)" && [ ! -e "${F}/pinged" ]; then
  ok "backup: undated entries are counted, the dated old ones still go, the backup still runs, nothing is pinged"
else
  bad "backup: undated entries are counted, the dated old ones still go, the backup still runs, nothing is pinged"
fi
left_all=1
for name in "${P_UNDATED[@]}"; do
  [ -f "${B}/pre-deploy/${name}/instance.sqlite" ] || left_all=''
done
if [ -n "${left_all}" ] && [ -f "${B}/pre-deploy/snapshot-2026-01-03T00-00-00-000Z" ] &&
  [ -L "${B}/pre-deploy/snapshot-2026-01-02T00-00-00-000Z" ] && [ -f "${tmp}/elsewhere/snapshot-2026-01-01T00-00-00-000Z/f" ]; then
  ok "backup: the prune removes nothing it cannot date, and never follows a symlink"
else
  bad "backup: the prune removes nothing it cannot date, and never follows a symlink"
fi

# A name holding a newline is one name (NUL-separated): its second line, the
# name of a symlink beside it, is never read as a name of its own, so the
# symlink stays and the count is true.
pre_deploy_case
mkdir -p "${B}/pre-deploy/snapshot-x
snapshot-2026-01-01T00-00-00-000Z"
mkdir -p "${tmp}/elsewhere/target"
ln -s "${tmp}/elsewhere/target" "${B}/pre-deploy/snapshot-2026-01-01T00-00-00-000Z"
run backup
if [ "${code}" -eq 1 ] && [ -L "${B}/pre-deploy/snapshot-2026-01-01T00-00-00-000Z" ] &&
  grep -qxF 'PASS pre-deploy -- 3 snapshot(s) taken 21 days ago or more removed' <<< "${out}" &&
  grep -qxF 'FAIL pre-deploy -- 2 item(s) in pre-deploy/ could not be dated as a snapshot and were left: docs/self-hosting/vps.md section 8' <<< "${out}"; then
  ok "backup: a name holding a newline is one name, so nothing beside it is removed under its second line"
else
  bad "backup: a name holding a newline is one name, so nothing beside it is removed under its second line"
fi

# A listing that fails is a FAIL, never "none": a folder it cannot enter, and
# one it can enter but not read (find fails).
if [ "$(id -u)" != 0 ]; then
  for mode in 000 300; do
    pre_deploy_case
    chmod "${mode}" "${B}/pre-deploy"
    run backup
    chmod 755 "${B}/pre-deploy"
    expect "backup: a pre-deploy listing that fails (mode ${mode}) is a FAIL at the end" 1 \
      '^FAIL backup -- done, but pre-deploy/ was not pruned'
    if grep -qxF 'FAIL pre-deploy -- pre-deploy/ could not be listed, so one taken 21 days ago or more may still be there' <<< "${out}" &&
      ! grep -q '^PASS pre-deploy' <<< "${out}" && grep -q ' restic backup ' <<< "$(calls)" && [ ! -e "${F}/pinged" ]; then
      ok "backup: a failed listing (mode ${mode}) is not read as none, the backup still runs, nothing is pinged"
    else
      bad "backup: a failed listing (mode ${mode}) is not read as none, the backup still runs, nothing is pinged"
    fi
  done
else
  printf 'SKIP backup: a pre-deploy listing that fails (root reads every folder)\n'
fi

# It does not wait on restic: no credentials, and the old snapshot still goes.
pre_deploy_case
rm "${V}/secrets-restic/b2-credentials"
run backup
expect "backup: with a credential missing, the prune still runs before the FAIL" 1 '^FAIL credentials -- secrets-restic/b2-credentials'
if [ ! -e "${B}/pre-deploy/${P_MONTHS}" ] && [ -d "${B}/pre-deploy/${P_YOUNG}" ]; then
  ok "backup: the prune does not wait on restic's credentials"
else
  bad "backup: the prune does not wait on restic's credentials"
fi

# Nor on a stalled backup service.
pre_deploy_case
rm -rf "${B:?}/${OLD}" "${B:?}/${NEW}"
run backup
if [ "${code}" -eq 1 ] && [ ! -e "${B}/pre-deploy/${P_MONTHS}" ]; then
  ok "backup: the prune runs even when there is no local snapshot to copy"
else
  bad "backup: the prune runs even when there is no local snapshot to copy"
fi

new_case
rm -rf "${B:?}/pre-deploy"
run backup
expect "backup: no pre-deploy folder yet is not a FAIL" 0 '^PASS backup -- its check pinged$'
if grep -qxF 'PASS pre-deploy -- no pre-deploy/ folder yet: nothing to remove' <<< "${out}"; then
  ok "backup: no pre-deploy folder yet is said"
else
  bad "backup: no pre-deploy folder yet is said"
fi

# pre-deploy/ a symlink: root follows nothing a uid-1000 writer could plant.
new_case
rm -rf "${B:?}/pre-deploy"
mkdir -p "${tmp}/target/${P_MONTHS}"
ln -s "${tmp}/target" "${B}/pre-deploy"
run backup
expect "backup: a pre-deploy symlink is a FAIL at the end, and the check is not pinged" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if [ -d "${tmp}/target/${P_MONTHS}" ] && grep -q ' restic backup ' <<< "$(calls)" && [ ! -e "${F}/pinged" ] &&
  grep -qxF 'FAIL pre-deploy -- pre-deploy/ is a symlink, not a folder: nothing was removed' <<< "${out}"; then
  ok "backup: a pre-deploy symlink is never followed, the backup still runs, nothing is pinged"
else
  bad "backup: a pre-deploy symlink is never followed, the backup still runs, nothing is pinged"
fi

# A plain file named pre-deploy is not "no folder yet" (#3998): something is
# there that is not the folder meant, and nothing was pruned.
new_case
rm -rf "${B:?}/pre-deploy"
printf 'not a folder\n' > "${B}/pre-deploy"
run backup
expect "backup: a plain file named pre-deploy is a FAIL at the end, and the check is not pinged" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if grep -qxF 'FAIL pre-deploy -- pre-deploy is not a folder: nothing was removed' <<< "${out}" &&
  ! grep -q '^PASS pre-deploy' <<< "${out}" && [ -f "${B}/pre-deploy" ] &&
  grep -q ' restic backup ' <<< "$(calls)" && [ ! -e "${F}/pinged" ]; then
  ok "backup: a plain file named pre-deploy is said, left, the backup still runs, nothing is pinged"
else
  bad "backup: a plain file named pre-deploy is said, left, the backup still runs, nothing is pinged"
fi

# The read-back proves what rm did (#3998). pre-deploy/ swapped for a
# symlink after the listing: rm is skipped (the folder is not the one meant)
# and that is a FAIL, never a PASS.
pre_deploy_case
ln -s fake "${tmp}/bin/find"
: > "${F}/find-swaps"
run backup
expect "backup: pre-deploy/ swapped for a symlink after the listing is a FAIL at the end" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if grep -qxF 'FAIL pre-deploy -- 3 of 3 snapshot(s) taken 21 days ago or more could not be removed' <<< "${out}" &&
  ! grep -q '^PASS pre-deploy' <<< "${out}" && [ -d "${B}/pre-deploy.moved/${P_MONTHS}" ] &&
  [ -d "${F}/pre-deploy.copy/${P_MONTHS}" ] && [ ! -e "${F}/pinged" ]; then
  ok "backup: a skipped rm is counted as not removed, and nothing is removed through the symlink"
else
  bad "backup: a skipped rm is counted as not removed, and nothing is removed through the symlink"
fi
# And swapped after rm ran: the read-back is made inside the folder rm ran
# in, not through a path that now leads somewhere empty.
pre_deploy_case
ln -s fake "${tmp}/bin/rm"
: > "${F}/rm-swaps"
run backup
if [ "${code}" -eq 1 ] &&
  grep -qxF 'FAIL pre-deploy -- 3 of 3 snapshot(s) taken 21 days ago or more could not be removed' <<< "${out}" &&
  ! grep -q '^PASS pre-deploy' <<< "${out}" && [ -d "${B}/pre-deploy.moved/${P_MONTHS}" ] && [ ! -e "${F}/pinged" ]; then
  ok "backup: the read-back is made in the folder rm ran in, not through a path that now leads elsewhere"
else
  bad "backup: the read-back is made in the folder rm ran in, not through a path that now leads elsewhere"
fi

# The guard asks the kernel where the shell is (#4148). Bash's builtin
# `pwd -P` resolves the path `cd` stored, not the folder the shell is in, so
# pre-deploy/ swapped for a symlink and back between `cd -P` and `pwd -P`
# passes it while the shell sits in the symlink's target. That race is inside
# `cd` itself and no test can time it, so run_cd_moves gives restic.sh a `cd`,
# imported from the environment, that leaves the same state every time: after
# the Nth cd into pre-deploy/ (N in ${F}/cd-moves), the folder the shell is
# in is moved aside to pre-deploy.moved/ and a folder put at the old path, a
# copy of it ("copy") or an empty one ("empty"). The stored path then names
# the new folder and the kernel the moved one, as the race leaves them. A
# third word "newline" moves it aside to pre-deploy and a newline instead
# (#4258), the sibling whose name `$(...)` would cut back to pre-deploy.
run_cd_moves() {
  local real_path="${PATH}"
  out="$(
    # shellcheck disable=SC2329 # invoked by restic.sh, which imports it
    cd() {
      builtin cd "$@" || return
      local target n how to moved="${OYL_FAKE_BACKUPS}/pre-deploy.moved"
      for target; do :; done
      [ "${target##*/}" = pre-deploy ] && [ -e "${OYL_FAKE_FIX:-}/cd-moves" ] || return 0
      read -r n how to < "${OYL_FAKE_FIX}/cd-moves"
      if [ "${n}" -gt 1 ]; then
        printf '%s %s %s\n' $((n - 1)) "${how}" "${to}" > "${OYL_FAKE_FIX}/cd-moves"
        return 0
      fi
      command rm -f "${OYL_FAKE_FIX}/cd-moves"
      [ "${to}" = newline ] && moved="${OYL_FAKE_BACKUPS}/pre-deploy"$'\n'
      mv "${OYL_FAKE_BACKUPS}/pre-deploy" "${moved}"
      if [ "${how}" = copy ]; then
        cp -R "${moved}" "${OYL_FAKE_BACKUPS}/pre-deploy"
      else
        mkdir "${OYL_FAKE_BACKUPS}/pre-deploy"
      fi
    }
    # Exported, so it is every bash child's `cd` in the run, not only restic.sh's.
    export -f cd
    OYL_FAKE_PATH="${real_path}" PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_FAKE_BACKUPS="${B}" \
      OYL_VPS_TEST_ROOT="${tmp}/root" bash "${V}/restic.sh" "$@" 2> /dev/null
  )"
  code=$?
}

# The rm's guard: the shell moved out of pre-deploy/ after its cd, so rm is
# skipped and nothing is removed anywhere. With the builtin, rm ran in the
# moved folder and the read-back there said PASS, while the folder at the
# path kept every one.
pre_deploy_case
printf '2 copy\n' > "${F}/cd-moves"
run_cd_moves backup
expect "backup: the shell moved out of pre-deploy/ before rm is a FAIL at the end" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if [ ! -e "${F}/cd-moves" ] &&
  grep -qxF 'FAIL pre-deploy -- 3 of 3 snapshot(s) taken 21 days ago or more could not be removed' <<< "${out}" &&
  ! grep -q '^PASS pre-deploy' <<< "${out}" && [ -d "${B}/pre-deploy/${P_MONTHS}" ] &&
  [ -d "${B}/pre-deploy.moved/${P_MONTHS}" ] && [ ! -e "${F}/pinged" ]; then
  ok "backup: the rm's guard asks the kernel where the shell is, not the path cd stored"
else
  bad "backup: the rm's guard asks the kernel where the shell is, not the path cd stored"
fi
# The listing's guard: the shell moved out of pre-deploy/ before find, so
# nothing is listed. With the builtin, find listed the moved folder and its
# names were then looked up in the empty one.
pre_deploy_case
printf '1 empty\n' > "${F}/cd-moves"
run_cd_moves backup
expect "backup: the shell moved out of pre-deploy/ before find is a FAIL at the end" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if [ ! -e "${F}/cd-moves" ] &&
  grep -qxF 'FAIL pre-deploy -- pre-deploy/ could not be listed, so one taken 21 days ago or more may still be there' <<< "${out}" &&
  ! grep -q 'could not be dated' <<< "${out}" && ! grep -q '^PASS pre-deploy' <<< "${out}" &&
  [ -d "${B}/pre-deploy.moved/${P_MONTHS}" ] && [ ! -e "${F}/pinged" ]; then
  ok "backup: the listing's guard asks the kernel where the shell is, not the path cd stored"
else
  bad "backup: the listing's guard asks the kernel where the shell is, not the path cd stored"
fi

# Both guards keep the trailing newline (#4258). The shell is moved into a
# sibling named pre-deploy and a newline: `$(/bin/pwd -P)` alone drops that
# newline and compares equal, so rm ran there and its read-back said PASS,
# and find listed it and its names were looked up in the empty pre-deploy/.
pre_deploy_case
printf '2 copy newline\n' > "${F}/cd-moves"
run_cd_moves backup
expect "backup: the shell moved to pre-deploy and a newline before rm is a FAIL at the end" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if [ ! -e "${F}/cd-moves" ] &&
  grep -qxF 'FAIL pre-deploy -- 3 of 3 snapshot(s) taken 21 days ago or more could not be removed' <<< "${out}" &&
  ! grep -q '^PASS pre-deploy' <<< "${out}" && [ -d "${B}/pre-deploy/${P_MONTHS}" ] &&
  [ -d "${B}/pre-deploy"$'\n'"/${P_MONTHS}" ] && [ ! -e "${F}/pinged" ]; then
  ok "backup: the rm's guard tells pre-deploy/ from a sibling named pre-deploy and a newline"
else
  bad "backup: the rm's guard tells pre-deploy/ from a sibling named pre-deploy and a newline"
fi
pre_deploy_case
printf '1 empty newline\n' > "${F}/cd-moves"
run_cd_moves backup
expect "backup: the shell moved to pre-deploy and a newline before find is a FAIL at the end" 1 \
  '^FAIL backup -- done, but pre-deploy/ was not pruned'
if [ ! -e "${F}/cd-moves" ] &&
  grep -qxF 'FAIL pre-deploy -- pre-deploy/ could not be listed, so one taken 21 days ago or more may still be there' <<< "${out}" &&
  ! grep -q 'could not be dated' <<< "${out}" && ! grep -q '^PASS pre-deploy' <<< "${out}" &&
  [ -d "${B}/pre-deploy"$'\n'"/${P_MONTHS}" ] && [ ! -e "${F}/pinged" ]; then
  ok "backup: the listing's guard tells pre-deploy/ from a sibling named pre-deploy and a newline"
else
  bad "backup: the listing's guard tells pre-deploy/ from a sibling named pre-deploy and a newline"
fi

# A snapshot that cannot be removed: read back, not taken from rm's word.
if [ "$(id -u)" != 0 ]; then
  pre_deploy_case
  chmod 555 "${B}/pre-deploy"
  run backup
  chmod 755 "${B}/pre-deploy"
  expect "backup: a prune that could not remove one is a FAIL at the end" 1 '^FAIL backup -- done, but pre-deploy/ was not pruned'
  if grep -qxF 'FAIL pre-deploy -- 3 of 3 snapshot(s) taken 21 days ago or more could not be removed' <<< "${out}" &&
    grep -q ' restic backup ' <<< "$(calls)" && [ ! -e "${F}/pinged" ]; then
    ok "backup: a failed prune is counted, the backup still runs, nothing is pinged"
  else
    bad "backup: a failed prune is counted, the backup still runs, nothing is pinged"
  fi
else
  printf 'SKIP backup: a failed prune (root removes a read-only folder'"'"'s entries)\n'
fi

new_case
rm "${V}/secrets-restic/ping-backup"
run backup
expect "backup: a missing ping file is a FAIL after the backup's PASS" 1 '^FAIL backup -- done, but its check could not be pinged'

new_case
printf 'http://hc-ping.example.org/plain\n' > "${V}/secrets-restic/ping-backup"
run backup
expect "backup: a ping URL that is not https is refused, and nothing is sent" 1 '^FAIL backup -- done, but its check could not be pinged'
if [ ! -e "${F}/pinged" ]; then ok "backup: nothing sent for a URL that is not https"; else bad "backup: nothing sent for a URL that is not https"; fi

new_case
: > "${F}/fail-ping"
run backup
expect "backup: a ping that fails is a FAIL" 1 '^FAIL backup -- done, but its check could not be pinged'
# The fake never waits; the real curl sleeps through a 429's whole Retry-After
# unless --retry-max-time bounds it (#5082).
if [ "$(grep -c '^curl .* --config -$' "${F}/calls")" = 1 ] && grep -qE '^curl .*--retry-max-time (1?[0-9]|20) .*--config -$' "${F}/calls"; then
  ok "backup: a Retry-After of hours does not hold the ping up"
else
  bad "backup: a Retry-After of hours does not hold the ping up"
fi

new_case
run forget
expect "forget: forgets by the retention, prunes, then pings its own check" 0 '^PASS forget -- its check pinged$'
if grep -qE "run --rm -T restic forget .*--host onyourleft --tag oyl-complete --keep-within 1d --keep-within-daily 7d --prune --max-unused 0$" <<< "$(calls)" &&
  grep -qF 'url = "https://hc-ping.example.org/0d7c1f5e-forget-fixture"' "${F}/pinged" 2> /dev/null; then
  ok "forget: the stated retention over complete snapshots only, --prune, and the forget check's ping"
else
  bad "forget: the stated retention over complete snapshots only, --prune, and the forget check's ping"
fi
if grep -qE "run --rm -T restic snapshots --json --quiet --no-lock --host onyourleft --tag $" <<< "$(calls)" &&
  ! grep -qE 'restic forget --quiet .*[0-9a-f]{64}' <<< "$(calls)"; then
  ok "forget: asks for the incomplete snapshots, and forgets none when there are none"
else
  bad "forget: asks for the incomplete snapshots, and forgets none when there are none"
fi

# Snapshots restic left incomplete (untagged): forgotten by id once over 6
# hours old; a younger one may be a backup not yet tagged.
new_case
printf '[{"time":"2026-11-30T23:00:00Z","tree":"aa","paths":["/backups"],"hostname":"onyourleft","id":"%s","short_id":"aa"},{"time":"2026-12-01T07:00:00.5+00:00","tree":"bb","paths":["/backups"],"hostname":"onyourleft","id":"%s","short_id":"bb"}]\n' \
  "$(printf 'a%.0s' $(seq 64))" "$(printf 'b%.0s' $(seq 64))" > "${F}/untagged"
run forget
expect "forget: an incomplete snapshot over 6 hours old is forgotten, then the retention" 0 '^PASS forget -- its check pinged$'
if grep -qE "run --rm -T restic forget --quiet --retry-lock 30m -o s3.connections=2 a{64}$" <<< "$(calls)" &&
  grep -qxF 'PASS forget -- 1 incomplete snapshot(s) forgotten' <<< "${out}" &&
  [ "$(grep -n ' restic forget --quiet .*a\{64\}' <<< "$(calls)" | cut -d : -f 1)" -lt "$(grep -n -- '--prune' <<< "$(calls)" | cut -d : -f 1)" ]; then
  ok "forget: the old one by its id, before the prune; the one an hour old kept"
else
  bad "forget: the old one by its id, before the prune; the one an hour old kept"
fi

# A stalled backup service: the newest local snapshot stays the same.
new_case
printf '%s\n' $((1796112000 + 5 * 3600 - 1)) > "${F}/now"
run backup
expect "backup: a local snapshot 6 h 59 min 59 s old is copied" 0 '^PASS backup -- its check pinged$'
new_case
printf '%s\n' $((1796112000 + 5 * 3600)) > "${F}/now"
run backup
expect "backup: a local snapshot 7 hours old means the backup service stopped" 1 '^FAIL backup -- the newest local snapshot is over 7 hours old'
if ! grep -q ' restic backup ' <<< "$(calls)" && [ ! -e "${F}/pinged" ]; then
  ok "backup: nothing copied and nothing pinged when the backup service stopped"
else
  bad "backup: nothing copied and nothing pinged when the backup service stopped"
fi

# A local snapshot named in the future (#3877) is not the newest one taken:
# restic would copy it, tag it complete and ping. The same bound check.sh's
# local-snapshot line has: up to 5 minutes ahead of the clock is skew.
new_case
mkdir "${B}/snapshot-2026-12-01T08-04-59-000Z"
run backup
expect "backup: a local snapshot 4 min 59 s ahead of the clock is copied" 0 '^PASS backup -- its check pinged$'
new_case
mkdir "${B}/snapshot-2026-12-01T08-05-00-000Z"
run backup
expect "backup: a local snapshot 5 minutes ahead of the clock is a FAIL" 1 '^FAIL backup -- the newest local snapshot is dated ahead of the clock'
if ! grep -q ' restic backup ' <<< "$(calls)" && [ ! -e "${F}/pinged" ]; then
  ok "backup: nothing copied and nothing pinged for a future-dated local snapshot"
else
  bad "backup: nothing copied and nothing pinged for a future-dated local snapshot"
fi

# A name holding a newline is not a name the backup service writes (#3877):
# read a line at a time, its first line posed as the newest snapshot, and
# restic copied nothing of /backups but still tagged and pinged.
new_case
mkdir "${B}/snapshot-2026-12-01T07-00-00-000Z"$'\n'"x"
run backup
expect "backup: a name holding a newline is refused, and the newest real snapshot is copied" 0 '^PASS backup -- its check pinged$'
if grep -qE " --exclude !/backups/${NEW} --exclude /backups/pre-deploy /backups$" <<< "$(calls)"; then
  ok "backup: the newline name's first line is never let back in"
else
  bad "backup: the newline name's first line is never let back in"
fi

new_case
run check
expect "check: checks a subset of the data, then pings its own check" 0 '^PASS check -- its check pinged$'
if grep -qE "run --rm -T restic check .*--read-data-subset=5%$" <<< "$(calls)" &&
  grep -qF 'url = "https://hc-ping.example.org/0d7c1f5e-check-fixture"' "${F}/pinged" 2> /dev/null; then
  ok "check: --read-data-subset=5%, and the check's own ping"
else
  bad "check: --read-data-subset=5%, and the check's own ping"
fi

# --- the timers -------------------------------------------------------------------

new_case
run install-timers
expect "timers: written and enabled" 0 '^PASS timers -- '
units="${tmp}/root/etc/systemd/system"
timer_ok() {
  local name="$1" calendar="$2" step="$3"
  grep -qxF "OnCalendar=${calendar}" "${units}/${name}.timer" 2> /dev/null &&
    grep -qxF 'Persistent=true' "${units}/${name}.timer" &&
    grep -qxF "ExecStart=/usr/bin/env bash \"${V}/restic.sh\" ${step}" "${units}/${name}.service" 2> /dev/null &&
    grep -qxF 'Type=oneshot' "${units}/${name}.service"
}
if timer_ok onyourleft-restic-backup '*-*-* 00/6:15:00' backup; then
  ok "timers: the backup every 6 hours"
else
  bad "timers: the backup every 6 hours"
fi
if timer_ok onyourleft-restic-forget '*-*-* 00/6:45:00' forget && timer_ok onyourleft-restic-check 'Sun *-*-* 04:45:00' check; then
  ok "timers: forget half an hour after each backup, check weekly"
else
  bad "timers: forget half an hour after each backup, check weekly"
fi

if grep -qxF 'systemctl enable --now onyourleft-restic-backup.timer onyourleft-restic-forget.timer onyourleft-restic-check.timer' <<< "$(calls)"; then
  ok "timers: all three enabled and started"
else
  bad "timers: all three enabled and started"
fi
if ! grep -rqE 'Environment|secrets-restic|hc-ping' "${units}"; then
  ok "timers: no unit holds a credential or a ping URL"
else
  bad "timers: no unit holds a credential or a ping URL"
fi
if [ "$(cat "${units}"/*.service | grep -c '^ExecStartPre=/usr/bin/env bash /usr/local/sbin/onyourleft-restic-guard$')" = 3 ] &&
  [ -x "${tmp}/root/usr/local/sbin/onyourleft-restic-guard" ]; then
  ok "timers: every service runs the guard, written outside the clone, before restic.sh"
else
  bad "timers: every service runs the guard, written outside the clone, before restic.sh"
fi
guard
if [ "${code}" -eq 0 ] && [ -z "${out}" ]; then ok "guard: passes the clone as installed"; else bad "guard: passes the clone as installed"; fi
chmod o+w "${V}/restic.sh"
guard
GUARD_SAYS="FAIL timers -- not run as root: not there, not owned by root or the clone's installer, or others can write to it"
if [ "${code}" -eq 1 ] && [ "${out}" = "${GUARD_SAYS}: apps/instance/deploy/vps/restic.sh" ]; then
  ok "guard: refuses a restic.sh others can write to, and names it"
else
  bad "guard: refuses a restic.sh others can write to, and names it"
fi
chmod o-w "${V}/restic.sh"
for path in "${V}/.env" "${REPO}/apps" "${REPO}/apps/instance/deploy"; do
  chmod o+w "${path}"
  guard
  if [ "${code}" -eq 1 ]; then ok "guard: refuses ${path#"${REPO}"/} others can write to"; else bad "guard: refuses ${path#"${REPO}"/} others can write to"; fi
  chmod o-w "${path}"
done
printf '%s|4242 4242 755\n' "${V}/lib.sh" > "${F}/stat-as"
guard
if [ "${code}" -eq 1 ]; then ok "guard: refuses a lib.sh owned by another user"; else bad "guard: refuses a lib.sh owned by another user"; fi
read -r own_uid own_gid _ <<< "$(stat -c '%u %g %a' "${REPO}" 2> /dev/null || stat -f '%u %g %Lp' "${REPO}")"
printf '%s|%s 4242 775\n' "${REPO}/.git" "${own_uid}" > "${F}/stat-as"
guard
if [ "${code}" -eq 1 ] && [ "${out}" = "${GUARD_SAYS}: .git" ]; then ok "guard: refuses a .git a foreign group can write to"; else bad "guard: refuses a .git a foreign group can write to"; fi
printf '%s|0 %s 775\n' "${REPO}/.git" "${own_gid}" > "${F}/stat-as"
guard
if [ "${code}" -eq 0 ]; then ok "guard: accepts root's, group-writable by the owner's own group"; else bad "guard: accepts root's, group-writable by the owner's own group"; fi
rm "${F}/stat-as"
mv "${V}/lib.sh" "${V}/lib.sh.away"
guard
if [ "${code}" -eq 1 ] && [ "${out}" = "${GUARD_SAYS}: apps/instance/deploy/vps/lib.sh" ]; then
  ok "guard: refuses a path that is not there, and names it"
else
  bad "guard: refuses a path that is not there, and names it"
fi
mv "${V}/lib.sh.away" "${V}/lib.sh"

new_case
chmod o+w "${V}" "${REPO}"
run install-timers
expect "timers: not installed over a clone others can write to" 1 '^FAIL timers -- not run as root: '
# #5115: which path, by where it is in the clone and never by where the clone is.
if [ "${out}" = "${GUARD_SAYS}: the clone's folder, apps/instance/deploy/vps" ]; then
  ok "timers: install-timers names every path it refused"
else
  bad "timers: install-timers names every path it refused"
fi
if ! grep -q '^systemctl' <<< "$(calls)"; then ok "timers: nothing enabled over such a clone"; else bad "timers: nothing enabled over such a clone"; fi
chmod o-w "${V}" "${REPO}"

# --- build ------------------------------------------------------------------------

new_case
run build
expect "build: from the deployed commit, verified, scanned, and named in .env" 0 '^PASS build -- \.env names the new image$'
if grep -qxF "OYL_RESTIC_IMAGE=onyourleft-restic:${COMMIT:0:12}" "${V}/.env" &&
  grep -qxF 'OYL_INSTANCE_IMAGE=onyourleft-instance:v1' "${V}/.env" &&
  grep -qxF 'OYL_BACKUP_DIR=/srv/backups' "${V}/.env"; then
  ok "build: .env gains OYL_RESTIC_IMAGE and keeps every other line"
else
  bad "build: .env gains OYL_RESTIC_IMAGE and keeps every other line"
fi
if [ "$(cat "${F}/context" 2> /dev/null)" = restic-0.20.0.tar.gz ]; then
  ok "build: the build context holds the source tarball and nothing else"
else
  bad "build: the build context holds the source tarball and nothing else"
fi
name="$(working_names)"
if [ -n "${name}" ] && grep -qE '^verify-dhi-image ghcr\.io/openzigs/dhi/golang:' <<< "$(calls)" &&
  ! grep -qE '^verify-dhi-image --vex-dir .*golang' <<< "$(calls)" &&
  grep -qE '^verify-dhi-image --vex-dir .* ghcr\.io/openzigs/dhi/static:' <<< "$(calls)" &&
  grep -q '^check-build-provenance ' <<< "$(calls)" &&
  grep -qE "^scan-image-cves --vex .*base\.vex\.json ${name}$" <<< "$(calls)" &&
  grep -qE "^docker buildx build --quiet --load --metadata-file .* -f ${V}/restic/Dockerfile -t ${name} " <<< "$(calls)"; then
  ok "build: verifies the compiler and the final base, checks the provenance, scans with the base's VEX document"
else
  bad "build: verifies the compiler and the final base, checks the provenance, scans with the base's VEX document"
fi
if [ "$(grep -E '^(check-image-layers|scan-image-cves) ' <<< "$(calls)" | cut -d ' ' -f 1 | tr '\n' ' ')" = 'check-image-layers scan-image-cves ' ] &&
  grep -qxF "check-image-layers ${name}" <<< "$(calls)"; then
  ok "build: the image's layers are read for a setuid, setgid or capability file before the scan"
else
  bad "build: the image's layers are read for a setuid, setgid or capability file before the scan"
fi
if [ ! -e "${F}/fd9" ]; then ok "build: nothing it runs is given the lock's fd"; else bad "build: nothing it runs is given the lock's fd"; fi
# The name `.env` holds is given last, and the working name taken away.
if [ "$(grep -v '^chown ' "${F}/calls" | tail -n 3)" = "scan-image-cves --vex $(sed -n 's/^scan-image-cves --vex \([^ ]*\) .*/\1/p' "${F}/calls") ${name}
docker tag ${name} onyourleft-restic:${COMMIT:0:12}
docker image rm ${name}" ]; then
  ok "build: the image gets the name .env holds only after the scan"
else
  bad "build: the image gets the name .env holds only after the scan"
fi
run build
if [ "$(grep -c '^OYL_RESTIC_IMAGE=' "${V}/.env")" = 1 ]; then
  ok "build: a second build replaces the line rather than adding one"
else
  bad "build: a second build replaces the line rather than adding one"
fi

# scan-instance-image.yml's own use: no .env, and it reads the name from one.
new_case
rm "${V}/.env"
run build
expect "build: with no .env, as CI's scan job runs it, one is made" 0 '^PASS build -- \.env names the new image$'
if [ "$(cat "${V}/.env")" = "OYL_RESTIC_IMAGE=onyourleft-restic:${COMMIT:0:12}" ]; then
  ok "build: and it names the image, and nothing else"
else
  bad "build: and it names the image, and nothing else"
fi

# #5115: `.env` keeps its owner and mode. This runs as root on the box, and it
# used to leave root's file in a clone that is not root's.
new_case
chmod 640 "${V}/.env"
: > "${F}/chown-as-root"
printf '4242 4343 640\n' > "${F}/env-as"
run build
expect "build: over a .env another user owns, as root" 0 '^PASS build -- \.env names the new image$'
mode="$(stat -c '%a' "${V}/.env" 2> /dev/null || stat -f '%Lp' "${V}/.env")"
if grep -qxF 'chown -h 4242:4343 new.env' <<< "$(calls)" && [ "${mode}" = 640 ] && [ -z "$(find "${V}" -name '.env.*')" ]; then
  ok "build: .env is given back to its owner and group, with its mode, and nothing is left beside it"
else
  bad "build: .env is given back to its owner and group, with its mode, and nothing is left beside it (${mode})"
fi
if [ "$(id -u)" != 0 ]; then
  # Without root, a file that cannot be given back is left as it was.
  new_case
  printf '4242 4343 644\n' > "${F}/env-as"
  before="$(cat "${V}/.env")"
  run build
  expect "build: a .env that cannot be given back to its owner is not replaced" 1 '^FAIL build -- could not write OYL_RESTIC_IMAGE into \.env$'
  if [ "$(cat "${V}/.env")" = "${before}" ] && [ -z "$(find "${V}" -name '.env.*')" ]; then
    ok "build: and .env is as it was, with nothing left beside it"
  else
    bad "build: and .env is as it was, with nothing left beside it"
  fi
  # But root's own, which an earlier build left, becomes the caller's.
  new_case
  printf '0 0 644\n' > "${F}/env-as"
  run build
  expect "build: a .env an earlier build left root's becomes the caller's" 0 '^PASS build -- \.env names the new image$'
fi

# A .env that is a link is refused before anything is fetched or built, with
# the reason; one that leads nowhere is no "no .env" either.
for to in file nowhere; do
  new_case
  [ "${to}" = nowhere ] || cp "${V}/.env" "${F}/env-elsewhere"
  rm "${V}/.env"
  ln -s "${F}/env-elsewhere" "${V}/.env"
  run build
  expect "build: a .env that is a symbolic link is refused (${to})" 1 '^FAIL build -- \.env is a symbolic link'
  if [ -z "$(calls)" ] && [ -L "${V}/.env" ] && ! grep -q OYL_RESTIC_IMAGE "${F}/env-elsewhere" 2> /dev/null; then
    ok "build: and nothing is fetched, built or written (${to})"
  else
    bad "build: and nothing is fetched, built or written (${to})"
  fi
done

# The folder is not root's, so a name in it may change while root works there.
# .env becomes a link between its opening and the look at its name:
new_case
: > "${F}/env-swaps"
run build
expect "build: a .env that is not the file that was opened is refused" 1 '^FAIL build -- could not write OYL_RESTIC_IMAGE into \.env$'
if [ -L "${V}/.env" ] && ! grep -q OYL_RESTIC_IMAGE "${F}/env-moved" && [ -z "$(find "${V}" -name '.env.*')" ]; then
  ok "build: and neither the link nor its file is written"
else
  bad "build: and neither the link nor its file is written"
fi
# the folder the new one is made in becomes a link to another:
new_case
mkdir "${F}/a-folder"
chmod 700 "${F}/a-folder"
: > "${F}/a-folder/new.env"
before="$(cat "${V}/.env")"
ln -s fake "${tmp}/bin/mktemp"
run build
rm "${tmp}/bin/mktemp"
expect "build: nothing is written through a link in place of the new file's folder" 1 '^FAIL build -- could not write OYL_RESTIC_IMAGE into \.env$'
if [ "$(cat "${V}/.env")" = "${before}" ] && ! grep -q '^chown' <<< "$(calls)" && [ "$(ls -A "${F}/a-folder")" = new.env ] && [ ! -s "${F}/a-folder/new.env" ]; then
  ok "build: and .env is as it was"
else
  bad "build: and .env is as it was"
fi
# and .env becomes a link to a folder just before the move, which replaces it:
new_case
mkdir "${F}/a-folder"
: > "${F}/chown-swaps"
run build
expect "build: a link to a folder is replaced by the new .env" 0 '^PASS build -- \.env names the new image$'
if [ -f "${V}/.env" ] && [ ! -L "${V}/.env" ] && [ -z "$(ls -A "${F}/a-folder")" ]; then
  ok "build: and nothing is moved into that folder"
else
  bad "build: and nothing is moved into that folder"
fi

new_case
printf 'commit=%s\n' 0000000000000000000000000000000000000000 > "${V}/.deployed"
run build
expect "build: refused at a commit deploy.sh did not verify" 1 '^FAIL build -- the checkout is not the commit deploy.sh verified'
if ! grep -qE '^(docker|curl)' <<< "$(calls)"; then ok "build: nothing fetched or built for an unverified commit"; else bad "build: nothing fetched or built for an unverified commit"; fi

new_case
rm "${V}/.deployed"
run build
expect "build: refused with no deploy recorded" 1 '^FAIL build -- the checkout is not the commit deploy.sh verified'

new_case
printf 'changed\n' >> "${V}/restic.compose.yaml"
run build
expect "build: refused over a changed tracked file" 1 '^FAIL build -- the clone has changes to tracked files'

new_case
: > "${F}/other-tarball"
run build
expect "build: a tarball that is not the pinned one is refused" 1 '^FAIL source -- the tarball is not the one restic/Dockerfile pins$'
if ! grep -q '^docker buildx' <<< "$(calls)"; then ok "build: nothing built from a tarball that does not match"; else bad "build: nothing built from a tarball that does not match"; fi

new_case
: > "${F}/fail-check-build-provenance"
run build
expect "build: a provenance that is not the verified pins is refused" 1 '^FAIL build -- the build resolved an image'
if ! grep -q '^OYL_RESTIC_IMAGE=' "${V}/.env"; then ok "build: .env untouched after a refused provenance"; else bad "build: .env untouched after a refused provenance"; fi

new_case
: > "${F}/fail-check-image-layers"
run build
expect "build: an image whose layers fail the check is not used" 1 '^FAIL image layers -- '
if ! grep -q '^OYL_RESTIC_IMAGE=' "${V}/.env" && ! grep -q '^scan-image-cves ' <<< "$(calls)"; then
  ok "build: .env untouched, and nothing scanned, after a failed layer check"
else
  bad "build: .env untouched, and nothing scanned, after a failed layer check"
fi

new_case
printf 'scan-image-cves: CVE002 img: CVE-2026-0001 in p 1, fixed in 2 (HIGH)\n' > "${F}/say-scan-image-cves"
: > "${F}/fail-scan-image-cves"
run build
expect "build: an image whose CVE scan fails is not used" 1 '^FAIL CVE scan -- .*section 8\.3'
if ! grep -q '^OYL_RESTIC_IMAGE=' "${V}/.env"; then ok "build: .env untouched after a failed scan"; else bad "build: .env untouched after a failed scan"; fi
# A second build at one commit: `.env` already holds this name (#5099).
if ! grep -qE "^docker .*onyourleft-restic:${COMMIT:0:12}( |$)" <<< "$(calls)"; then
  ok "build: a refused image never gets the name .env may already hold"
else
  bad "build: a refused image never gets the name .env may already hold"
fi
# #5099: a refusal that names nothing gives the operator nothing to act on.
if grep -qxF 'scan-image-cves: CVE002 img: CVE-2026-0001 in p 1, fixed in 2 (HIGH)' "${F}/stderr" && ! grep -q 'CVE-2026-0001' <<< "${out}"; then
  ok "build: a refused scan names its findings on stderr, and stdout stays PASS and FAIL lines"
else
  bad "build: a refused scan names its findings on stderr, and stdout stays PASS and FAIL lines"
fi

new_case
: > "${F}/fail-tag-image"
run build
expect "build: an image that cannot be named is not used" 1 '^FAIL build -- the checked image could not be named$'
if ! grep -q '^OYL_RESTIC_IMAGE=' "${V}/.env"; then ok "build: .env untouched when the image could not be named"; else bad "build: .env untouched when the image could not be named"; fi

new_case
: > "${F}/fail-verify-static"
run build
expect "build: a base that does not verify is refused before the build" 1 '^FAIL base image -- '
if ! grep -q '^docker buildx' <<< "$(calls)"; then ok "build: nothing built on an unverified base"; else bad "build: nothing built on an unverified base"; fi

new_case
: > "${F}/fail-verify-golang"
run build
expect "build: a compiler image that does not verify is refused before the build" 1 '^FAIL compiler image -- '
if ! grep -q '^docker buildx' <<< "$(calls)"; then ok "build: nothing built with an unverified compiler"; else bad "build: nothing built with an unverified compiler"; fi

# --- one build at a time, and nothing left behind (#5110) -------------------------

# Two builds at one commit: the first still building, the second refused before
# it fetches or builds anything, and the first then done as if it were alone.
new_case
: > "${F}/hold-build"
(
  run build
  printf '%s\n%s\n' "${code}" "${out}" > "${F}/first"
) &
first=$!
waited=0
while [ ! -e "${F}/building" ] && [ "${waited}" -lt 300 ]; do
  sleep 0.1
  waited=$((waited + 1))
done
before="$(calls)"
run build
expect "build: refused while another build runs" 1 '^FAIL build -- another restic\.sh build, or a deploy\.sh, is running on this box'
if [ -e "${F}/building" ] && [ "$(calls)" = "${before}" ] && [ ! -e "${F}/first" ]; then
  ok "build: the refused one fetches, builds and removes nothing"
else
  bad "build: the refused one fetches, builds and removes nothing"
fi
rm "${F}/hold-build"
wait "${first}"
out="$(cat "${F}/first")"
if [ "$(head -n 1 "${F}/first")" = 0 ] && grep -qxF "OYL_RESTIC_IMAGE=onyourleft-restic:${COMMIT:0:12}" "${V}/.env" &&
  [ "$(grep -c '^docker buildx build ' <<< "$(calls)")" = 1 ]; then
  ok "build: and the first one ends as it would have alone"
else
  bad "build: and the first one ends as it would have alone"
fi
run build
expect "build: the lock goes with the run that held it" 0 '^PASS build -- \.env names the new image$'

# A script stopped with kill leaves its `docker buildx build` running, and the
# lock is free (#5159). The next build shares no name with it, and removes only
# its own: the first one's may still be in use.
new_case
: > "${F}/hold-build"
run build &
first=$!
waited=0
while [ ! -s "${F}/building" ] && [ "${waited}" -lt 300 ]; do
  sleep 0.1
  waited=$((waited + 1))
done
read -r left_running script < "${F}/building"
kill "${script}"
wait "${first}"
run build
expect "build: runs beside one that outlived its stopped script" 0 '^PASS build -- \.env names the new image$'
kill -0 "${left_running}" 2> /dev/null && [ -e "${F}/hold-build" ]
outlived=$?
own="$(working_names | tail -n 1)"
other="$(working_names | head -n 1)"
if [ "${outlived}" -eq 0 ] && [ "$(working_names | wc -l | tr -d ' ')" = 2 ] && [ "${own}" != "${other}" ]; then
  ok "build: and its working image name is its own"
else
  bad "build: and its working image name is its own"
fi
# The first line is the stopped script's own way out, before the next began.
if [ "$(grep -E '^docker (image|tag|rmi|system|builder)' "${F}/calls")" = "docker image rm ${other}
docker tag ${own} onyourleft-restic:${COMMIT:0:12}
docker image rm ${own}" ]; then
  ok "build: and it names and removes only the image it built"
else
  bad "build: and it names and removes only the image it built"
fi
# The guide finds what is left by these two patterns.
pattern="$(sed -nE "s/^pgrep -af '(onyourleft-restic[^']*)'.*/\\1/p" "${GUIDE}")"
listed="$(sed -nE "s/^sudo docker image ls .* \\| grep '(onyourleft-restic[^']*)'.*/\\1/p" "${GUIDE}")"
if [ -n "${pattern}" ] && [ "$(grep -c "^docker buildx build .*${pattern}" "${F}/calls")" = 2 ] &&
  [ -n "${listed}" ] && grep -q "${listed}" <<< "${other}" &&
  ! grep -q "${listed}" "${V}/.env"; then
  ok "build: and the guide's patterns find it, and not the image .env names"
else
  bad "build: and the guide's patterns find it, and not the image .env names"
fi
rm "${F}/hold-build"
waited=0
while kill -0 "${left_running}" 2> /dev/null && [ "${waited}" -lt 300 ]; do
  sleep 0.1
  waited=$((waited + 1))
done

# deploy.sh's own lock, as a deploy holds it: opened to append. Partway through
# one the clone and `.deployed` name different commits, so a build that read
# `.deployed` before it took the lock would refuse for that instead.
new_case
printf 'commit=%s\n' 0000000000000000000000000000000000000000 > "${V}/.deployed"
exec 8>> "${V}/.deployed.lock"
PATH="${tmp}/bin:${PATH}" flock -n 8
run build
exec 8>&-
expect "build: refused while a deploy.sh runs" 1 '^FAIL build -- another restic\.sh build, or a deploy\.sh, is running on this box'
if [ -z "$(calls)" ]; then ok "build: nothing fetched, built or removed beside a deploy"; else bad "build: nothing fetched, built or removed beside a deploy"; fi
# shellcheck disable=SC2016 # deploy.sh's own text
if grep -qxF 'LOCK="${HERE}/.deployed.lock"' "${HERE}/deploy.sh"; then
  ok "build: and that is the file deploy.sh locks"
else
  bad "build: and that is the file deploy.sh locks"
fi

new_case
rm "${V}/.deployed.lock"
run build
expect "build: refused with no lock file to hold" 1 '^FAIL build -- there is no \.deployed\.lock to hold'
if [ -z "$(calls)" ] && [ ! -e "${V}/.deployed.lock" ]; then ok "build: and root does not make one"; else bad "build: and root does not make one"; fi

# A link to a file that could be locked: not followed, and not replaced.
new_case
mv "${V}/.deployed.lock" "${F}/lock-elsewhere"
ln -s "${F}/lock-elsewhere" "${V}/.deployed.lock"
run build
expect "build: refused when the lock file is a symbolic link" 1 '^FAIL build -- \.deployed\.lock is a symbolic link'
if [ -z "$(calls)" ] && [ -L "${V}/.deployed.lock" ]; then ok "build: and the link is left, with nothing fetched or built"; else bad "build: and the link is left, with nothing fetched or built"; fi

# Every refusal after the build takes the image it built off the disk, and says
# what it said before.
for refusal in 'fail-check-build-provenance|build --' 'fail-check-image-layers|image layers --' \
  'fail-scan-image-cves|CVE scan --' 'fail-tag-image|build --'; do
  new_case
  : > "${F}/${refusal%%|*}"
  run build
  expect "build: ${refusal%%|*} is refused, as before" 1 "^FAIL ${refusal#*|}"
  if [ "$(tail -n 1 "${F}/calls")" = "docker image rm $(working_names)" ]; then
    ok "build: and its candidate image is removed (${refusal%%|*})"
  else
    bad "build: and its candidate image is removed (${refusal%%|*})"
  fi
done
new_case
printf 'commit=%s\n' 0000000000000000000000000000000000000000 > "${V}/.deployed"
run build
if [ "${code}" -eq 1 ] && ! grep -q 'image rm' <<< "$(calls)"; then
  ok "build: a refusal before the build removes no image"
else
  bad "build: a refusal before the build removes no image"
fi

# --- the guide's own commands (#5159) ---------------------------------------------

# Section 6.3 is followed from the clone's root: each `sed` that reads the
# deploy's record there finds it.
new_case
mkdir -p "${F}/root/apps/instance/deploy/vps"
printf 'tag=v2\ncommit=c2\nimage=i2\nprevious_tag=v1\nprevious_commit=c1\nprevious=i1\n' > "${F}/root/apps/instance/deploy/vps/.deployed"
section="$(sed -n '/^### 6\.3 /,/^### 6\.4 /p' "${GUIDE}" | tr -s ' \n' '  ')"
found=0
empty=0
while IFS= read -r command; do
  [ -n "${command}" ] || continue
  found=$((found + 1))
  [ -n "$(cd "${F}/root" && bash -c "${command}" 2> /dev/null)" ] || empty=$((empty + 1))
done <<< "$(grep -oE "sed -n 's/\^[a-z_]+=//p' [^])\`\" ]+" <<< "${section}")"
if [ "${found}" -ge 3 ] && [ "${empty}" -eq 0 ]; then
  ok "guide: each sed of section 6.3 reads .deployed from the clone's root"
else
  bad "guide: each sed of section 6.3 reads .deployed from the clone's root (${found} found, ${empty} print nothing)"
fi

# The comparison with a fresh clone: silent over what only a box has, and not
# over a released file that differs or one that is not released.
compare="$(sed -nE "s/^ *(diff -rq .*) \. <the clone's folder>\$/\\1/p" "${GUIDE}")"
git clone -q "${REPO}" "${F}/fresh" 2> /dev/null
mkdir "${V}/secrets" "${V}/secrets-alloy"
printf 'not released\n' | tee "${V}/secrets/one" > "${V}/secrets-alloy/one"
compared() { (cd "${F}/fresh" && bash -c "${compare} . \"\$1\"" _ "${REPO}" 2>&1); }
same="$(compared)"
status=$?
if [ -n "${compare}" ] && [ "${status}" -eq 0 ] && [ -z "${same}" ]; then
  ok "guide: the comparison says nothing of settings, secrets and the deploy's record"
else
  bad "guide: the comparison says nothing of settings, secrets and the deploy's record"
fi
printf '# changed\n' >> "${V}/restic.sh"
: > "${V}/compose.override.yaml"
if [ "$(compared | grep -cE 'restic\.sh differ$|^Only in .*: compose\.override\.yaml$')" = 2 ]; then
  ok "guide: and names a file that differs and one that is not released"
else
  bad "guide: and names a file that differs and one that is not released"
fi
# A link in a released file's place, to a copy that is the same for now.
cp "${V}/restic.compose.yaml" "${F}/elsewhere"
ln -sf "${F}/elsewhere" "${V}/restic.compose.yaml"
if grep -qE 'restic\.compose\.yaml .*symbolic link' <<< "$(compared)"; then
  ok "guide: and a link in a released file's place"
else
  bad "guide: and a link in a released file's place"
fi
# No released file has a name the comparison leaves out.
left_out="$(grep -oE -- '--exclude=[^ ]+' <<< "${compare}" | sed 's/^--exclude=//')"
if [ -n "${left_out}" ] && released="$(git -C "${HERE}/../../../.." ls-files | tr / '\n')" && [ -n "${released}" ] &&
  ! grep -qxF "${left_out}" <<< "${released}"; then
  ok "guide: and leaves out no released file"
else
  bad "guide: and leaves out no released file"
fi

# --- usage ------------------------------------------------------------------------

new_case
run
if [ "${code}" -eq 2 ]; then ok "no command is a usage error"; else bad "no command is a usage error"; fi
run prune-everything
if [ "${code}" -eq 2 ] && ! grep -q '^docker' <<< "$(calls)"; then ok "an unknown command is a usage error and runs nothing"; else bad "an unknown command is a usage error and runs nothing"; fi

# --- the real restic, when given -----------------------------------------------

if [ -n "${REAL_RESTIC}" ] && grep -q '^restic 0\.20\.' <<< "$("${REAL_RESTIC}" version 2> /dev/null)"; then
  export OYL_TEST_RESTIC="${REAL_RESTIC}"
  new_case
  # Something else in the folder: a stray directory and a loose file.
  mkdir -p "${B}/someone-elses" && printf 'stray\n' > "${B}/someone-elses/f" && printf 'loose\n' > "${B}/loose-file"
  run init
  run backup
  expect "real restic: a backup through restic.sh" 0 '^PASS backup -- its check pinged$'
  listed="$(RESTIC_REPOSITORY="${F}/repo" RESTIC_PASSWORD=fixture-restic-password "${OYL_TEST_RESTIC}" ls --no-lock latest 2> /dev/null)"
  if grep -q "/${NEW}/instance.sqlite$" <<< "${listed}" && ! grep -q '/pre-deploy' <<< "${listed}" &&
    ! grep -q "/${OLD}" <<< "${listed}" && ! grep -q '/\.partial-' <<< "${listed}" &&
    ! grep -q 'someone-elses' <<< "${listed}" && ! grep -q 'loose-file' <<< "${listed}"; then
    ok "real restic: the snapshot holds the newest local snapshot, and nothing of pre-deploy/, older ones, a partial or anything else"
  else
    bad "real restic: the snapshot holds the newest local snapshot, and nothing of pre-deploy/, older ones, a partial or anything else"
  fi
  if [ "$(RESTIC_REPOSITORY="${F}/repo" RESTIC_PASSWORD=fixture-restic-password "${OYL_TEST_RESTIC}" snapshots --no-lock --json --tag oyl-complete 2> /dev/null | grep -o '"id"' | wc -l | tr -d ' ')" = 1 ]; then
    ok "real restic: the snapshot is tagged complete"
  else
    bad "real restic: the snapshot is tagged complete"
  fi
  # A nested folder named pre-deploy is data, not deploy.sh's: kept.
  mkdir -p "${B}/snapshot-2026-12-01T18-00-00-000Z/blobs/pre-deploy"
  printf 'kept\n' > "${B}/snapshot-2026-12-01T18-00-00-000Z/blobs/pre-deploy/f"
  # Two hours after that one: since #3877 a snapshot ahead of the clock is refused.
  printf '1796155200\n' > "${F}/now"
  run backup
  listed="$(RESTIC_REPOSITORY="${F}/repo" RESTIC_PASSWORD=fixture-restic-password "${OYL_TEST_RESTIC}" ls --no-lock latest 2> /dev/null)"
  if grep -q '/blobs/pre-deploy/f$' <<< "${listed}"; then
    ok "real restic: the exclusion is anchored to the top-level pre-deploy/ only"
  else
    bad "real restic: the exclusion is anchored to the top-level pre-deploy/ only"
  fi
  run forget
  expect "real restic: forget with the retention and --max-unused 0 runs" 0 '^PASS forget -- its check pinged$'
  run check
  expect "real restic: the weekly check passes over what is left" 0 '^PASS check -- its check pinged$'
  unset OYL_TEST_RESTIC
else
  printf 'SKIP real restic: set OYL_TEST_RESTIC to a restic 0.20 binary to run it\n'
fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
