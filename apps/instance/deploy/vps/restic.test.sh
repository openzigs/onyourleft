#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for restic.sh beside this file (#3731).
#
# Each case runs the real restic.sh, copied with lib.sh and restic/Dockerfile
# into a FIXTURE repository (real git), with fake `docker`, `curl` and
# `systemctl` first on PATH that log every call and answer from the case's
# settings, and fake scripts/verify-dhi-image.sh, check-build-provenance.sh
# and scan-image-cves.sh in the fixture. The fixture's Dockerfile pins the
# SHA-256 of a small synthetic tarball in place of restic's, so the source
# check is the real one over bytes this suite controls.
#
# Every case asserts that stdout is PASS/FAIL lines only and holds no
# credential and no ping URL; the ping cases also assert that the URL reached
# curl on its standard input and never in its arguments. Synthetic values
# only: example.org names and made-up keys.
#
# Run: bash apps/instance/deploy/vps/restic.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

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
  for script in verify-dhi-image check-build-provenance scan-image-cves; do
    printf '#!/usr/bin/env bash\nprintf "%%s %%s\\n" %s "$*" >> "%s/calls"\n[ ! -e "%s/fail-%s" ]\n' \
      "${script}" "${F}" "${F}" "${script}" > "${REPO}/scripts/${script}.sh"
  done
  # verify-dhi-image.sh keeps a VEX document where --vex-dir says.
  # shellcheck disable=SC2016 # the stand-in's own code, expanded when it runs
  printf '#!/usr/bin/env bash\nprintf "verify-dhi-image %%s\\n" "$*" >> "%s/calls"\n[ ! -e "%s/fail-verify-dhi-image" ] || exit 1\nmkdir -p "$2" && : > "$2/base.vex.json"\n' \
    "${F}" "${F}" > "${REPO}/scripts/verify-dhi-image.sh"
  (
    cd "${REPO}" &&
      git init -q &&
      git -c user.name=fixture -c user.email=fixture@example.org add -A &&
      git -c user.name=fixture -c user.email=fixture@example.org commit -qm fixture
  )
  COMMIT="$(git -C "${REPO}" rev-parse HEAD)"
  printf 'tag=v1\ncommit=%s\nimage=onyourleft-instance:v1\n' "${COMMIT}" > "${V}/.deployed"
  printf 'OYL_INSTANCE_IMAGE=onyourleft-instance:v1\nOYL_BACKUP_DIR=/srv/backups\n' > "${V}/.env"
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
case "$(basename "$0")" in
  docker)
    printf 'docker %s\n' "$*" >> "${F}/calls"
    case "$*" in
      buildx\ build*)
        [ -e "${F}/fail-build" ] && exit 1
        args=("$@")
        n="${#args[@]}"
        ls -A "${args[n - 1]}" > "${F}/context"
        for ((i = 0; i < n; i++)); do
          [ "${args[i]}" = --metadata-file ] && printf '{}\n' > "${args[i + 1]}"
        done
        ;;
      compose\ *) [ -e "${F}/fail-restic" ] && exit 1 ;;
    esac
    exit 0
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
esac
FAKE
  chmod +x "${tmp}/bin/fake"
  local name
  for name in docker curl systemctl; do ln -s fake "${tmp}/bin/${name}"; done
}

run() {
  out="$(PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_VPS_TEST_ROOT="${tmp}/root" bash "${V}/restic.sh" "$@" 2> /dev/null)"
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

# --- backup, forget, check ------------------------------------------------------

new_case
run backup
expect "backup: restic backs the snapshots up, then pings its check" 0 '^PASS backup -- its check pinged$'
if grep -qE "^docker compose --project-directory ${V} -f ${V}/restic.compose.yaml run --rm -T restic backup .*--host onyourleft --exclude /backups/\.partial-\* /backups$" <<< "$(calls)"; then
  ok "backup: one restic backup of /backups, as host onyourleft, with partial snapshots excluded"
else
  bad "backup: one restic backup of /backups, as host onyourleft, with partial snapshots excluded"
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

new_case
run forget
expect "forget: forgets by the retention, prunes, then pings its own check" 0 '^PASS forget -- its check pinged$'
if grep -qE "run --rm -T restic forget .*--host onyourleft --keep-last 4 --keep-within-daily 7d --prune --max-unused 0$" <<< "$(calls)" &&
  grep -qF 'url = "https://hc-ping.example.org/0d7c1f5e-forget-fixture"' "${F}/pinged" 2> /dev/null; then
  ok "forget: the stated retention, --prune, and the forget check's ping"
else
  bad "forget: the stated retention, --prune, and the forget check's ping"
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
    grep -qxF "ExecStart=/usr/bin/env bash ${V}/restic.sh ${step}" "${units}/${name}.service" 2> /dev/null &&
    grep -qxF 'Type=oneshot' "${units}/${name}.service"
}
if timer_ok onyourleft-restic-backup '*-*-* 00/6:15:00' backup; then
  ok "timers: the backup every 6 hours"
else
  bad "timers: the backup every 6 hours"
fi
if timer_ok onyourleft-restic-forget 'Sun *-*-* 03:15:00' forget && timer_ok onyourleft-restic-check 'Sun *-*-* 04:45:00' check; then
  ok "timers: forget and check weekly, check after forget"
else
  bad "timers: forget and check weekly, check after forget"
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
if grep -qE '^verify-dhi-image --vex-dir .* ghcr\.io/openzigs/dhi/static:' <<< "$(calls)" &&
  grep -q '^check-build-provenance ' <<< "$(calls)" &&
  grep -qE "^scan-image-cves --vex .*base\.vex\.json onyourleft-restic:${COMMIT:0:12}$" <<< "$(calls)" &&
  grep -qE "^docker buildx build --quiet --load --metadata-file .* -f ${V}/restic/Dockerfile -t onyourleft-restic:${COMMIT:0:12} " <<< "$(calls)"; then
  ok "build: verifies the final base, checks the provenance, scans with the VEX document"
else
  bad "build: verifies the final base, checks the provenance, scans with the VEX document"
fi
run build
if [ "$(grep -c '^OYL_RESTIC_IMAGE=' "${V}/.env")" = 1 ]; then
  ok "build: a second build replaces the line rather than adding one"
else
  bad "build: a second build replaces the line rather than adding one"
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
: > "${F}/fail-scan-image-cves"
run build
expect "build: an image whose CVE scan fails is not used" 1 '^FAIL CVE scan -- '
if ! grep -q '^OYL_RESTIC_IMAGE=' "${V}/.env"; then ok "build: .env untouched after a failed scan"; else bad "build: .env untouched after a failed scan"; fi

new_case
: > "${F}/fail-verify-dhi-image"
run build
expect "build: a base that does not verify is refused before the build" 1 '^FAIL base image -- '
if ! grep -q '^docker buildx' <<< "$(calls)"; then ok "build: nothing built on an unverified base"; else bad "build: nothing built on an unverified base"; fi

# --- usage ------------------------------------------------------------------------

new_case
run
if [ "${code}" -eq 2 ]; then ok "no command is a usage error"; else bad "no command is a usage error"; fi
run prune-everything
if [ "${code}" -eq 2 ] && ! grep -q '^docker' <<< "$(calls)"; then ok "an unknown command is a usage error and runs nothing"; else bad "an unknown command is a usage error and runs nothing"; fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
