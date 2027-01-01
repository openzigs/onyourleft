#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for restore-drill.sh beside this file (#3731), against stubs.
#
# Each case runs the real restore-drill.sh, copied with lib.sh beside it into a
# fixture folder with a synthetic `secrets-restic/`, with fakes first on PATH:
# `docker` (which keeps the drill projects' volumes as files, so `down -v`
# really removes them and a leftover is seen), `uname`, `df`, `diskutil`,
# `tmutil`, `findmnt`, `lsblk` and `curl`. The fake `docker` plays restic's
# restore (it writes local snapshot folders where the drill mounted /restore),
# the instance's restore and verify, and the drill client's read-back and room
# (#3862), each failing when the case says so.
#
# Two things the fake does NOT play. Before the drill's first command on each
# Compose file it runs the REAL `docker compose config` over that file (the
# real compose.yaml and restic.compose.yaml, copied beside the script) with the
# drill's own drill.env, and fails as Compose would: a variable compose.yaml
# requires that drill.env does not set fails this suite, not the owner's
# drill. That needs Docker with Compose on the machine; CI's runner has it.
# Each call is a real Docker CLI run, so only the cases that touch `real-config`
# make it: the end-to-end pass, the Linux pass, and the missing variable.
# And when OYL_TEST_RESTIC names a restic 0.20 binary, the last block makes a
# real local repository, makes it READ-ONLY, and lets the drill's own restic
# arguments run against it.
#
# A case that needs the drill client's overall bound short (#3885) edits
# CLIENT_SECONDS in its own copy of the script, and checks the edit took.
#
# Every case asserts that stdout is PASS/FAIL lines only and names no fixture
# value, and the cases that get past the hygiene check also assert the wipe
# ran: the work directory holds nothing of the drill afterwards.
#
# Run: bash apps/instance/deploy/vps/restore-drill.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REAL_DOCKER="$(command -v docker || true)"
REAL_RESTIC="${OYL_TEST_RESTIC:-}"
unset OYL_TEST_RESTIC
if [ -z "${REAL_DOCKER}" ] || ! "${REAL_DOCKER}" compose version > /dev/null 2>&1; then
  printf 'restore-drill.test.sh: needs Docker with Compose, for the real docker compose config\n' >&2
  exit 1
fi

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

PING_URL='https://hc-ping.example.org/fixture-drill'
SECRET_VALUES=("${PING_URL}" hc-ping.example.org fixture-restic-password K004fixturekeyid
  fixture-application-key-value snapshot-2026 drill-athlete.pem drill-second-athlete.pem)

new_case() {
  cleanup
  # Resolved, as the drill resolves the paths it checks.
  tmp="$(cd "$(mktemp -d)" && pwd -P)"
  F="${tmp}/fix"
  V="${tmp}/vps"
  WORK="${tmp}/home/drill-work"
  mkdir -p "${F}" "${V}/secrets-restic" "${tmp}/bin" "${WORK}" "${tmp}/home"
  cp "${HERE}/restore-drill.sh" "${HERE}/lib.sh" "${HERE}/compose.yaml" "${HERE}/restic.compose.yaml" "${V}/"
  printf 's3:https://s3.example.org/fixture-bucket\n' > "${V}/secrets-restic/repository"
  printf 'fixture-restic-password\n' > "${V}/secrets-restic/restic-password"
  printf '[default]\naws_access_key_id = K004fixturekeyid\naws_secret_access_key = fixture-application-key-value\n' \
    > "${V}/secrets-restic/b2-credentials"
  printf '%s\n' "${PING_URL}" > "${V}/secrets-restic/ping-drill"
  # The fake never reads them: stand-ins, not keys, in a folder of their own.
  KEYS="${tmp}/keys"
  mkdir -p "${KEYS}"
  KEY1="${KEYS}/drill-athlete.pem"
  KEY2="${KEYS}/drill-second-athlete.pem"
  printf 'a stand-in for the drill athlete key\n' > "${KEY1}"
  printf 'a stand-in for the second drill athlete key\n' > "${KEY2}"
  # A Mac with FileVault on every volume, and the work directory,
  # secrets-restic/ and the keys' folder excluded from Time Machine.
  printf 'Darwin\n' > "${F}/uname"
  : > "${F}/tm-excluded"
  write_fakes
}

write_fakes() {
  cat > "${tmp}/bin/fake" << 'FAKE'
#!/usr/bin/env bash
F="${OYL_FAKE_FIX}"
args=("$@")
n="${#args[@]}"
# value_after <flag>: the argument after the first <flag>.
value_after() {
  local i
  for ((i = 0; i < n - 1; i++)); do
    [ "${args[i]}" = "$1" ] && { printf '%s' "${args[i + 1]}"; return 0; }
  done
  return 1
}
case "$(basename "$0")" in
  uname) cat "${F}/uname" ;;
  # A path under a prefix listed in `external` is on another volume.
  df)
    dev=/dev/disk3s5
    while IFS= read -r prefix; do
      [ -n "${prefix}" ] && case "${args[n - 1]}/" in "${prefix}/"*) dev=/dev/disk9s1 ;; esac
    done < "${F}/external" 2> /dev/null
    printf 'Filesystem 512-blocks Used Available Capacity Mounted on\n%s 100 1 99 1%% /Volumes/x\n' "${dev}"
    ;;
  diskutil)
    if [ -e "${F}/filevault-off-$(basename "$2")" ]; then printf '   FileVault:                 No\n'; else printf '   FileVault:                 Yes\n'; fi
    ;;
  tmutil)
    if [ -e "${F}/tm-excluded" ] && ! grep -qxF "$2" "${F}/tm-included" 2> /dev/null; then
      printf '[Excluded]    %s\n' "$2"
    else
      printf '[Included]    %s\n' "$2"
    fi
    ;;
  findmnt)
    if [ "${args[n - 1]}" = /var/lib/docker ] && [ -e "${F}/docker-root-plain" ]; then printf '/dev/sdb1\n'; else printf '/dev/mapper/root\n'; fi
    ;;
  lsblk) if [ "${args[n - 1]}" = /dev/sdb1 ]; then printf 'part\ndisk\n'; else cat "${F}/lsblk" 2> /dev/null; fi ;;
  curl)
    cat >> "${F}/pinged"
    printf 'curl %s\n' "$*" >> "${F}/calls"
    ;;
  docker)
    printf 'docker %s\n' "$*" >> "${F}/calls"
    project="$(value_after -p)"
    case "$*" in
      info\ *) printf '/var/lib/docker\n'; exit 0 ;;
      volume\ ls*)
        p="$(value_after --filter)"
        p="${p#label=com.docker.compose.project=}"
        [ -e "${F}/volume-${p}" ] && printf '%s_data\n' "${p}"
        exit 0
        ;;
      ps\ -aq*) exit 0 ;;
    esac
    # The real Compose's reading of the file, once per file and case.
    file="$(value_after -f)"
    if [ -e "${F}/real-config" ] && [ -n "${file}" ] && [ ! -e "${F}/config-$(basename "${file}")" ] && [ -n "$(value_after --env-file)" ]; then
      if "${OYL_REAL_DOCKER}" compose -p "${project}" --project-directory "$(value_after --project-directory)" -f "${file}" \
        --env-file "$(value_after --env-file)" config -q > /dev/null 2> "${F}/config-error"; then
        printf 'ok\n' > "${F}/config-$(basename "${file}")"
      else
        printf 'failed\n' > "${F}/config-$(basename "${file}")"
        exit 1
      fi
    fi
    [ "$(cat "${F}/config-$(basename "${file}")" 2> /dev/null)" = failed ] && exit 1
    case "$*" in
      *' down -v '*)
        [ -e "${F}/sticky-${project}" ] || rm -f "${F}/volume-${project}"
        # Its containers stopped: a hung drill client's among them.
        rm -f "${F}/hang-room"
        ;;
      *' run '*' restic restore latest '*)
        : > "${F}/volume-${project}"
        [ -e "${F}/fail-restic" ] && exit 1
        mount="$(value_after -v)"
        host="${mount%%:/restore}"
        if [ -n "${OYL_TEST_RESTIC:-}" ]; then
          # The drill's own restic arguments, against the real read-only
          # repository; the snapshot's /backups is read as the fixture's.
          rargs=()
          seen=0
          for arg in "$@"; do
            if [ "${seen}" = 1 ]; then
              case "${arg}" in latest) arg="latest:${OYL_FAKE_SRC}" ;; /restore) arg="${host}" ;; esac
              rargs+=("${arg}")
            fi
            [ "${seen}" = 0 ] && [ "${arg}" = restic ] && seen=1
          done
          # A restore that tries to lock a read-only repository retries for
          # minutes: a minute is enough to call that a failure.
          limit=()
          command -v timeout > /dev/null 2>&1 && limit=(timeout 60)
          RESTIC_REPOSITORY="${F}/repo" RESTIC_PASSWORD=fixture-restic-password RESTIC_CACHE_DIR="${F}/cache" \
            ${limit[@]+"${limit[@]}"} "${OYL_TEST_RESTIC}" "${rargs[@]}"
          exit $?
        fi
        if [ ! -e "${F}/no-snapshot" ]; then
          mkdir -p "${host}/backups/snapshot-2026-12-06T06-00-00-000Z" "${host}/backups/snapshot-2026-12-06T12-00-00-000Z"
        fi
        ;;
      *'cli.ts restore '*)
        : > "${F}/volume-${project}"
        printf '%s\n' "${args[n - 1]}" > "${F}/restored-snapshot"
        [ ! -e "${F}/fail-restore" ]
        ;;
      *'cli.ts verify'*)
        if [ -e "${F}/bad-verify" ]; then
          printf '{"command":"verify","integrity":false}\n'
        else
          printf '{"command":"verify","integrity":true,"rows":{},"blobs":2}\n'
        fi
        ;;
      *' up -d '*) [ ! -e "${F}/fail-up" ] ;;
      *' instance-key reset'*) exit 0 ;;
      *'drill.ts read-back '*)
        if [ -e "${F}/fail-read-back" ]; then
          printf 'PASS read-back -- signed in as the drill athlete, on the restored instance\n'
          printf 'FAIL read-back -- the drill athlete has no synced ride on the restored instance\n'
          exit 1
        fi
        printf 'PASS read-back -- signed in as the drill athlete, on the restored instance\n'
        printf 'PASS read-back -- 1 synced ride(s) read back, each record and file as it was synced\n'
        ;;
      *'drill.ts room '*)
        printf 'PASS room -- signed in as both drill athletes, on the restored instance\n'
        printf 'PASS room -- a sealed group ride opened, its synthetic route served back as it was sent\n'
        # A client that hangs until its container is stopped, or 20 s pass:
        # then it finishes, and passes, as if nothing bounded it.
        for _ in $(seq 1 20); do
          [ -e "${F}/hang-room" ] || break
          sleep 1
        done
        if [ -e "${F}/fail-room" ]; then
          printf 'FAIL room -- the second client was not seated: its socket was closed 4007\n'
          exit 1
        fi
        printf 'PASS room -- two clients seated, each with a ticket the instance issued and the room\342\200\231s welcome\n'
        # A client that stops short and still exits 0.
        [ -e "${F}/short-room" ] && exit 0
        printf 'PASS room -- the room is over once both clients left, and its route no longer served\n'
        ;;
    esac
    ;;
esac
FAKE
  chmod +x "${tmp}/bin/fake"
  local name
  for name in docker uname df diskutil tmutil findmnt lsblk curl; do ln -s fake "${tmp}/bin/${name}"; done
}

# run: the drill, from the case's own folder, so that a relative key path
# names a real folder there and only the absolute-path check refuses it.
run() {
  out="$(cd "${tmp}" && HOME="${tmp}/home" PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_DRILL_WORK_DIR="${WORK}" \
    OYL_REAL_DOCKER="${REAL_DOCKER}" OYL_FAKE_SRC="${tmp}/src" \
    OYL_DRILL_KEY_FILE="${KEY1}" OYL_DRILL_SECOND_KEY_FILE="${KEY2}" \
    OYL_INSTANCE_IMAGE=onyourleft-instance:v1 \
    OYL_RESTIC_IMAGE=onyourleft-restic:v1 bash "${V}/restore-drill.sh" "$@" 2> /dev/null)"
  code=$?
}

# expect <case> <exit> <FAIL step or ''> : the exit, the one FAIL line's step
# (or none), PASS/FAIL lines only, no fixture value printed.
expect() {
  local name="$1" want="$2" failing="$3" line value got
  while IFS= read -r line; do
    case "${line}" in 'PASS '* | 'FAIL '* | '') ;; *)
      bad "${name}: a line that is neither PASS nor FAIL"
      return
      ;;
    esac
  done <<< "${out}"
  for value in "${SECRET_VALUES[@]}" "${WORK}" "${tmp}"; do
    if grep -qF -- "${value}" <<< "${out}"; then
      bad "${name}: printed a value it must not"
      return
    fi
  done
  got="$(grep '^FAIL ' <<< "${out}" | sed 's/^FAIL //; s/ -- .*//' | tr '\n' '|')"
  if [ "${code}" -ne "${want}" ] || [ "${got}" != "${failing}" ]; then
    bad "${name}: exit ${code}, FAIL steps [${got}], wanted exit ${want} and [${failing}]"
    return
  fi
  ok "${name}"
}

# wiped <case>: nothing of the drill is left in the work directory or Docker.
wiped() {
  if [ -z "$(ls -A "${WORK}")" ] && ! ls "${F}"/volume-* > /dev/null 2>&1 &&
    grep -q '^PASS wipe -- ' <<< "${out}"; then
    ok "$1: wiped, and the wipe checked"
  else
    bad "$1: wiped, and the wipe checked"
  fi
}

new_case
: > "${F}/real-config"
run
expect "the drill passes end to end" 0 ''
wiped "the drill passes end to end"
if grep -qxF 'PASS read-back -- 1 synced ride(s) read back, each record and file as it was synced' <<< "${out}" &&
  grep -qE '^PASS drill -- PASS, in [0-9]+ s$' <<< "${out}"; then
  ok "the drill passes the client's lines through and prints its total time"
else
  bad "the drill passes the client's lines through and prints its total time"
fi
if [ "$(cat "${F}/restored-snapshot" 2> /dev/null)" = /backups/snapshot-2026-12-06T12-00-00-000Z ]; then
  ok "the drill restores the newest local snapshot restic brought back"
else
  bad "the drill restores the newest local snapshot restic brought back"
fi
if grep -qE '^docker compose -p onyourleft-drill-restic .* run --rm -T -v .*:/restore restic restore latest --no-lock --host onyourleft --tag oyl-complete --target /restore$' "${F}/calls"; then
  ok "restic restores with --no-lock (a read-only key works) and only a snapshot tagged complete"
else
  bad "restic restores with --no-lock (a read-only key works) and only a snapshot tagged complete"
fi
if [ "$(cat "${F}/config-compose.yaml" 2> /dev/null)" = ok ] && [ "$(cat "${F}/config-restic.compose.yaml" 2> /dev/null)" = ok ]; then
  ok "drill.env sets every variable compose.yaml and restic.compose.yaml require (the real docker compose config)"
else
  bad "drill.env sets every variable compose.yaml and restic.compose.yaml require (the real docker compose config)"
  sed 's/^/     | /' "${F}/config-error" 2> /dev/null
fi
if [ "$(grep -c '^PASS hygiene -- ' <<< "${out}")" = 5 ]; then
  ok "the hygiene check passes the work directory, secrets-restic/, Docker's data root and the keys' folders"
else
  bad "the hygiene check passes the work directory, secrets-restic/, Docker's data root and the keys' folders"
fi
if grep -qxF "url = \"${PING_URL}\"" "${F}/pinged" 2> /dev/null && ! grep -qF -- "${PING_URL}" "${F}/calls"; then
  ok "the drill pings its check, the URL on curl's stdin"
else
  bad "the drill pings its check, the URL on curl's stdin"
fi
if grep -qE '^curl .*--retry-max-time (1?[0-9]|20) .*--config -$' "${F}/calls"; then
  ok "the drill's ping is not held up by a Retry-After of hours (#5082)"
else
  bad "the drill's ping is not held up by a Retry-After of hours (#5082)"
fi
if grep -qE '^docker compose -p onyourleft-drill .* run --rm --no-deps -T -v .*drill-athlete\.pem:/run/drill/key:ro --entrypoint node backup src/operator/drill\.ts read-back --url http://instance:8787 --origin https://drill\.example\.invalid --key /run/drill/key$' "${F}/calls"; then
  ok "the read-back runs the drill client in the instance image, against the restored instance, key read-only"
else
  bad "the read-back runs the drill client in the instance image, against the restored instance, key read-only"
fi
if grep -qE '^docker compose -p onyourleft-drill .* run --rm --no-deps -T -v .*/drill-athlete\.pem:/run/drill/key:ro -v .*/drill-second-athlete\.pem:/run/drill/second-key:ro --entrypoint node backup src/operator/drill\.ts room --url http://instance:8787 --origin https://drill\.example\.invalid --key /run/drill/key --second-key /run/drill/second-key$' "${F}/calls"; then
  ok "the room runs the drill client in the instance image, against the restored instance, both keys read-only"
else
  bad "the room runs the drill client in the instance image, against the restored instance, both keys read-only"
fi
if [ "$(grep -c '^PASS room -- ' <<< "${out}")" = 5 ] &&
  grep -qE '^PASS room -- two clients joined a room on the restored instance, and it is over, in [0-9]+ s$' <<< "${out}"; then
  ok "the room's four client lines pass through, and its own line has its timing"
else
  bad "the room's four client lines pass through, and its own line has its timing"
fi
if [ "$(grep -E '^PASS (read-back|room|ping) -- ' <<< "${out}" | sed 's/^PASS //; s/ -- .*//' | uniq | tr '\n' ' ')" = 'read-back room ping ' ]; then
  ok "the room runs after the read-back, and the drill is pinged only after it"
else
  bad "the room runs after the read-back, and the drill is pinged only after it"
fi

# The read-back: a failed one fails the drill, and the drill still wipes.
new_case
: > "${F}/fail-read-back"
run
expect "a failed read-back fails the drill" 1 'read-back|read-back|'
wiped "a failed read-back"
if [ ! -e "${F}/pinged" ]; then ok "a failed drill pings nothing"; else bad "a failed drill pings nothing"; fi
if ! grep -q 'drill\.ts room ' "${F}/calls"; then
  ok "a failed read-back: no room after it"
else
  bad "a failed read-back: no room after it"
fi

# The room (#3862): a join that fails fails the drill, and the drill still wipes.
new_case
: > "${F}/fail-room"
run
expect "a client that is not seated in the room fails the drill" 1 'room|room|'
wiped "a client not seated in the room"
if [ ! -e "${F}/pinged" ]; then ok "a failed room pings nothing"; else bad "a failed room pings nothing"; fi

# A client that never finishes (#3885): the drill stops reading it at its
# bound, fails, and the wipe still runs and stops its container.
new_case
sed 's/^CLIENT_SECONDS=600$/CLIENT_SECONDS=2/' "${V}/restore-drill.sh" > "${V}/bounded.sh" && mv "${V}/bounded.sh" "${V}/restore-drill.sh"
: > "${F}/hang-room"
at="$(date +%s)"
run
took=$(($(date +%s) - at))
if grep -qx 'CLIENT_SECONDS=2' "${V}/restore-drill.sh"; then
  expect "a room client that never finishes fails the drill at its bound" 1 'room|room|'
  wiped "a room client that never finishes"
  if grep -qxF 'FAIL room -- the drill client did not finish within 2 s' <<< "${out}" && [ "${took}" -lt 15 ]; then
    ok "a hung room client: the drill names the bound, and stops waiting at it"
  else
    bad "a hung room client: the drill names the bound, and stops waiting at it (took ${took} s)"
  fi
else
  bad "a room client that never finishes: CLIENT_SECONDS could not be shortened in the copy"
fi

# A client that exits 0 having printed fewer PASS lines than a room takes.
new_case
: > "${F}/short-room"
run
expect "a room client that stops short of the room being over fails the drill" 1 'room|'

# The wipe check: a volume left behind is a FAIL.
new_case
: > "${F}/sticky-onyourleft-drill"
run
expect "a leftover volume fails the wipe check" 1 'wipe|'
new_case
: > "${F}/sticky-onyourleft-drill-restic"
run
expect "a leftover restic cache volume fails the wipe check" 1 'wipe|'

# Each step's failure stops the drill there, and the wipe still runs.
for step in fail-restic:'restic restore' no-snapshot:'restic restore' fail-restore:'cli restore' bad-verify:'cli verify' fail-up:start; do
  new_case
  : > "${F}/${step%%:*}"
  run
  expect "a ${step%%:*} stops the drill at ${step#*:}" 1 "${step#*:}|"
  wiped "a ${step%%:*}"
  if ! grep -qE 'drill\.ts (read-back|room) ' "${F}/calls"; then
    ok "a ${step%%:*}: nothing read back, and no room, after it"
  else
    bad "a ${step%%:*}: nothing read back, and no room, after it"
  fi
done

# Hygiene: each untrue is a FAIL before Docker is touched.
new_case
: > "${F}/filevault-off-disk3s5"
run
expect "an unencrypted disk stops the drill first" 1 'hygiene|'
if [ ! -e "${F}/calls" ]; then ok "an unencrypted disk: no docker call"; else bad "an unencrypted disk: no docker call"; fi

new_case
rm "${F}/tm-excluded"
run
expect "a work directory Time Machine backs up stops the drill first" 1 'hygiene|'
if [ ! -e "${F}/calls" ]; then ok "a work directory not excluded: no docker call"; else bad "a work directory not excluded: no docker call"; fi

new_case
mkdir -p "${tmp}/home/Library/CloudStorage/Drive"
WORK="${tmp}/home/Library/CloudStorage/Drive/drill-work"
mkdir -p "${WORK}"
run
expect "a work directory inside a sync folder stops the drill first" 1 'hygiene|'

new_case
WORK="${tmp}/home/Documents/drill-work"
mkdir -p "${WORK}"
run
expect "a work directory in a Mac's Documents, which iCloud may sync, stops the drill first" 1 'hygiene|'

new_case
printf 'Linux\n' > "${F}/uname"
printf 'crypt\npart\ndisk\n' > "${F}/lsblk"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n# a restore drill\n' > "${WORK}/CACHEDIR.TAG"
: > "${F}/real-config"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n' > "${V}/secrets-restic/CACHEDIR.TAG"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n' > "${KEYS}/CACHEDIR.TAG"
run
expect "Linux: dm-crypt under the disk and a CACHEDIR.TAG pass" 0 ''

new_case
printf 'Linux\n' > "${F}/uname"
printf 'part\ndisk\n' > "${F}/lsblk"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n' > "${WORK}/CACHEDIR.TAG"
run
expect "Linux: no dm-crypt under the disk stops the drill" 1 'hygiene|'

new_case
printf 'Linux\n' > "${F}/uname"
printf 'crypt\n' > "${F}/lsblk"
run
expect "Linux: no CACHEDIR.TAG stops the drill" 1 'hygiene|'

# A variable compose.yaml newly requires and drill.env does not set stops the
# drill at its first Compose command, and this suite sees it.
new_case
: > "${F}/real-config"
# shellcheck disable=SC2016 # a Compose variable, for Compose to read
printf '\nx-drill-probe: ${OYL_A_NEW_REQUIRED_SETTING:?set it}\n' >> "${V}/compose.yaml"
run
expect "a variable compose.yaml requires and drill.env lacks fails the drill" 1 'cli restore|'
wiped "a variable compose.yaml requires"

# FileVault is read for the volume each path is on, not the boot volume.
new_case
printf '%s\n' "${WORK}" > "${F}/external"
: > "${F}/filevault-off-disk9s1"
run
expect "a work directory on a volume FileVault does not cover stops the drill" 1 'hygiene|'
if [ ! -e "${F}/calls" ]; then ok "an unencrypted work volume: no docker call"; else bad "an unencrypted work volume: no docker call"; fi

new_case
printf '%s\n' "${V}/secrets-restic" > "${F}/external"
: > "${F}/filevault-off-disk9s1"
run
expect "secrets-restic/ on a volume FileVault does not cover stops the drill" 1 'hygiene|'

new_case
printf '%s\n' "${V}/secrets-restic" > "${F}/tm-included"
run
expect "secrets-restic/ that Time Machine backs up stops the drill" 1 'hygiene|'

new_case
mv "${V}" "${tmp}/home/Library/CloudStorage/Drive/vps" 2> /dev/null || { mkdir -p "${tmp}/home/Library/CloudStorage/Drive" && mv "${V}" "${tmp}/home/Library/CloudStorage/Drive/vps"; }
V="${tmp}/home/Library/CloudStorage/Drive/vps"
run
expect "secrets-restic/ in a clone inside a sync folder stops the drill" 1 'hygiene|'

new_case
rm -rf "${V}/secrets-restic"
run
expect "no secrets-restic/ stops the drill at hygiene" 1 'hygiene|'

new_case
# The work directory and secrets-restic/ are elsewhere, on encrypted volumes:
# only the Docker data root's check can stop this one.
WORK="${tmp}/elsewhere/drill-work"
mkdir -p "${WORK}"
printf '%s\n' "${tmp}/home" > "${F}/external"
: > "${F}/filevault-off-disk9s1"
run
expect "a Mac whose home volume (Docker Desktop's disk image) is not encrypted stops the drill" 1 'hygiene|'
if grep -q "^FAIL hygiene -- Docker's data root" <<< "${out}" && [ "$(grep -c '^PASS hygiene' <<< "${out}")" = 3 ]; then
  ok "a Mac's unencrypted home volume: the Docker data root line is the one that fails"
else
  bad "a Mac's unencrypted home volume: the Docker data root line is the one that fails"
fi

new_case
printf 'Linux\n' > "${F}/uname"
printf 'crypt\npart\ndisk\n' > "${F}/lsblk"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n' > "${WORK}/CACHEDIR.TAG"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n' > "${V}/secrets-restic/CACHEDIR.TAG"
: > "${F}/docker-root-plain"
run
expect "Linux: Docker's data root on an unencrypted disk stops the drill" 1 'hygiene|'

# The drill athletes' keys (#3885): absolute paths, in a folder kept as
# secrets-restic/ is, each checked before Docker is touched.
for which in KEY1 KEY2; do
  new_case
  # A path relative to where the drill runs: -v would make it a named volume.
  printf -v "${which}" '%s' "keys/$(basename "${!which}")"
  run
  expect "a relative ${which} path stops the drill first" 1 'hygiene|'
  if [ ! -e "${F}/calls" ]; then ok "a relative ${which} path: no docker call"; else bad "a relative ${which} path: no docker call"; fi
done

new_case
printf '%s\n' "${KEYS}" > "${F}/tm-included"
run
expect "a keys' folder that Time Machine backs up stops the drill first" 1 'hygiene|'
if [ ! -e "${F}/calls" ]; then ok "a keys' folder backed up: no docker call"; else bad "a keys' folder backed up: no docker call"; fi

new_case
printf '%s\n' "${KEYS}" > "${F}/external"
: > "${F}/filevault-off-disk9s1"
run
expect "a keys' folder on a volume FileVault does not cover stops the drill" 1 'hygiene|'

new_case
mkdir -p "${tmp}/home/Library/CloudStorage/Drive/keys"
cp "${KEY2}" "${tmp}/home/Library/CloudStorage/Drive/keys/"
KEY2="${tmp}/home/Library/CloudStorage/Drive/keys/drill-second-athlete.pem"
run
expect "a second key in a sync folder stops the drill" 1 'hygiene|'

new_case
printf 'Linux\n' > "${F}/uname"
printf 'crypt\npart\ndisk\n' > "${F}/lsblk"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n' > "${WORK}/CACHEDIR.TAG"
printf 'Signature: 8a477f597d28d172789f06886806bc55\n' > "${V}/secrets-restic/CACHEDIR.TAG"
run
expect "Linux: a keys' folder with no CACHEDIR.TAG stops the drill" 1 'hygiene|'

# Setup: what the drill needs, before it starts.
new_case
rm "${KEY2}"
run
expect "no second drill athlete key stops the drill before it starts" 1 'setup|'
wiped "no second drill athlete key"

new_case
rm "${V}/secrets-restic/ping-drill"
run
expect "no drill ping URL stops the drill before it starts" 1 'setup|'
wiped "no drill ping URL"

new_case
mkdir -p "${WORK}/onyourleft-drill"
run
expect "a folder an earlier drill left stops the drill, and is removed" 1 'setup|'
wiped "a folder an earlier drill left"

new_case
run extra
if [ "${code}" -eq 2 ] && [ ! -e "${F}/calls" ]; then ok "an argument is a usage error"; else bad "an argument is a usage error"; fi

# --- the real restic, against a READ-ONLY repository, when given ------------------

if [ -n "${REAL_RESTIC}" ] && grep -q '^restic 0\.20\.' <<< "$("${REAL_RESTIC}" version 2> /dev/null)"; then
  new_case
  export OYL_TEST_RESTIC="${REAL_RESTIC}"
  real() { RESTIC_REPOSITORY="${F}/repo" RESTIC_PASSWORD=fixture-restic-password "${REAL_RESTIC}" "$@"; }
  mkdir -p "${tmp}/src/backups/snapshot-2026-12-06T06-00-00-000Z"
  printf 'complete\n' > "${tmp}/src/backups/snapshot-2026-12-06T06-00-00-000Z/instance.sqlite"
  real init -q > /dev/null 2>&1
  id="$(real backup -q --json --host onyourleft "${tmp}/src/backups" 2> /dev/null | grep -oE '"snapshot_id":"[0-9a-f]{64}"' | cut -d '"' -f 4)"
  real tag -q --add oyl-complete "${id}" > /dev/null 2>&1
  # A newer snapshot restic left untagged (as after its exit 3).
  mkdir -p "${tmp}/src/backups/snapshot-2026-12-06T12-00-00-000Z"
  printf 'incomplete\n' > "${tmp}/src/backups/snapshot-2026-12-06T12-00-00-000Z/instance.sqlite"
  real backup -q --host onyourleft "${tmp}/src/backups" > /dev/null 2>&1
  chmod -R a-w "${F}/repo"
  run
  chmod -R u+w "${F}/repo"
  unset OYL_TEST_RESTIC
  if grep -qE '^PASS restic restore -- the latest snapshot, in [0-9]+ s$' <<< "${out}"; then
    ok "real restic: the drill's restore runs against a repository it cannot write to"
  else
    bad "real restic: the drill's restore runs against a repository it cannot write to"
  fi
  if [ "$(cat "${F}/restored-snapshot" 2> /dev/null)" = /backups/snapshot-2026-12-06T06-00-00-000Z ]; then
    ok "real restic: the drill restores the snapshot tagged complete, not a newer untagged one"
  else
    bad "real restic: the drill restores the snapshot tagged complete, not a newer untagged one"
  fi
else
  printf 'SKIP real restic: set OYL_TEST_RESTIC to a restic 0.20 binary to run it\n'
fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
